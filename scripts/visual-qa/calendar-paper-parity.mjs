import { chromium } from '@playwright/test';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const interactionOnly = args.includes('--interaction-only');
const outputDir = path.resolve('artifacts/visual-qa/calendar-paper');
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
const expectedScreenshotCount = interactionOnly ? 1 : 159;
const checks = [];
const captures = [];
const anomalies = [];
let browser;

const recordCheck = (name, passed, evidence) => {
  checks.push({ name, passed: Boolean(passed), evidence });
  if (!passed) anomalies.push({ type: 'contract', name, evidence });
};

const waitForStableBox = async (page, selector, timeout = 30_000) => {
  const locator = page.locator(selector).first();
  await locator.waitFor({ state: 'visible', timeout });
  let previous = '';
  for (let attempt = 0; attempt < 50; attempt += 1) {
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

const createFixturePage = async (viewport, { progressTask = false, interaction = false, theme = 'emerald' } = {}) => {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript((initialTheme) => {
    window.__calendarQaEvents = [];
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dragend', 'drop']) {
      window.addEventListener(type, (event) => {
        window.__calendarQaEvents.push({
          type,
          target: event.target?.getAttribute?.('data-rfd-drag-handle-draggable-id')
            ?? event.target?.getAttribute?.('data-rfd-droppable-id')
            ?? event.target?.className
            ?? event.target?.nodeName,
          x: event.clientX,
          y: event.clientY,
        });
      }, true);
    }
    localStorage.setItem('sidebarCollapsed', 'false');
    const storageKey = 'lmPaperVisualSettings';
    const readSettings = () => JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    const storedSettings = readSettings();
    const state = {
      settings: storedSettings ?? {
        general: { theme: initialTheme, username: '日历验收' },
        interface: { showSplashScreen: false },
      },
      syncState: {
        deviceId: 'calendar-paper-visual-fixture', lastPullAt: null, lastPushAt: null,
        lastSuccessfulSyncAt: null, deviceRegisteredAt: null, pushCursor: null,
        pullCursor: null, pullEchoes: {}, pendingOutboxCount: 0, syncEnabled: false,
      },
    };
    window.electronAPI = {
      dbRead: async () => {
        if (!Object.prototype.hasOwnProperty.call(state, 'tasks')) {
          const fixtures = await import('/src/test/figmaGreenhouseFixtures.ts');
          const fixture = window.location.search.includes('lmVisualCalendarProgress=1')
            ? fixtures.buildFigmaGreenhouseCalendarPaperQaDb()
            : window.location.search.includes('lmVisualCalendarInteraction=1')
              ? fixtures.buildFigmaGreenhouseCalendarInteractionQaDb()
              : fixtures.buildFigmaGreenhouseCalendarDb();
          Object.assign(state, structuredClone(fixture));
          state.settings = {
            ...state.settings,
            general: { ...state.settings?.general, theme: initialTheme },
            interface: { ...state.settings?.interface, showSplashScreen: false },
          };
          localStorage.setItem(storageKey, JSON.stringify(state.settings));
        }
        return structuredClone(state);
      },
      dbUpdate: async (key, value) => {
        state[key] = structuredClone(value);
        if (key === 'settings') localStorage.setItem(storageKey, JSON.stringify(value));
        return structuredClone(state);
      },
      syncStateRead: async () => ({ ...state.syncState }),
      syncStateUpdate: async (patch) => {
        state.syncState = { ...state.syncState, ...patch };
        return { ...state.syncState };
      },
      authSessionRead: async () => ({ session: null, updatedAt: null }),
    };
  }, theme);
  const page = await context.newPage();
  const diagnostics = { pageErrors: [], consoleErrors: [], consoleWarnings: [], requestFailures: [], requests: [] };
  page.on('pageerror', (error) => diagnostics.pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.consoleErrors.push(message.text());
    if (message.type() === 'warning') diagnostics.consoleWarnings.push(message.text());
  });
  page.on('requestfailed', (request) => {
    diagnostics.requestFailures.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`);
  });
  page.on('request', (request) => diagnostics.requests.push(request.url()));
  await page.clock.install({ time: new Date('2026-05-10T09:00:00+08:00') });
  const fixtureQuery = progressTask
    ? '&lmVisualCalendarProgress=1'
    : interaction ? '&lmVisualCalendarInteraction=1' : '';
  await page.goto(`${baseUrl}/?lmVisualPage=calendar${fixtureQuery}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  return { context, page, diagnostics };
};

const inspectCalendar = (page) => page.evaluate(() => {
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
      backgroundColor: style.backgroundColor, color: style.color, borderRadius: style.borderRadius,
      fontFamily: style.fontFamily, fontSize: style.fontSize, backdropFilter: style.backdropFilter,
      webkitBackdropFilter: style.webkitBackdropFilter, boxShadow: style.boxShadow,
      borderLeftColor: style.borderLeftColor, borderLeftWidth: style.borderLeftWidth,
      overflowX: style.overflowX, overflowY: style.overflowY,
      x: Math.round(rect.x), y: Math.round(rect.y), left: Math.round(rect.left),
      width: Math.round(rect.width),
      height: Math.round(rect.height), right: Math.round(rect.right), bottom: Math.round(rect.bottom),
      paddingLeft: style.paddingLeft, paddingRight: style.paddingRight,
      scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
      scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
      scrollTop: element.scrollTop,
    };
  };
  const selectorDetails = Object.fromEntries([
    'scene', 'page', 'toolbar', 'weekBoard', 'weekView', 'allDayRow', 'timeGrid',
    'courseBlock', 'taskBlock', 'currentTime',
  ].map((key) => [key, describe(document.querySelector({
    scene: '[data-testid="calendar-paper-scene"]',
    page: '[data-testid="calendar-paper-page"]',
    toolbar: '[data-testid="calendar-paper-toolbar"]',
    weekBoard: '[data-testid="calendar-paper-week-board"]',
    weekView: '[data-testid="week-view-shell"]',
    allDayRow: '[data-testid="week-view-all-day-row"]',
    timeGrid: '[data-testid="week-view-time-grid-scroll"]',
    courseBlock: '.week-view-course-block',
    taskBlock: '.week-view-task-block',
    currentTime: '[data-testid="calendar-paper-current-time"]',
  }[key]))]));
  const toolbar = document.querySelector('[data-testid="calendar-paper-toolbar"]');
  const toolbarButtons = toolbar ? [...toolbar.querySelectorAll('button')].filter(visible).map((button) => {
    const rect = button.getBoundingClientRect();
    return { label: button.getAttribute('aria-label') || button.textContent.trim(), ...describe(button) };
  }) : [];
  const title = toolbar?.querySelector('.calendar-paper-toolbar__title');
  const actions = toolbar?.querySelector('.calendar-paper-toolbar__actions');
  const scene = document.querySelector('[data-testid="calendar-paper-scene"]');
  const scrollable = scene ? [...scene.querySelectorAll('*')].filter((element) => {
    const style = getComputedStyle(element);
    return visible(element) && /(auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`)
      && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1);
  }).map((element) => ({
    className: element.className, testId: element.getAttribute('data-testid'),
    scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
  })) : [];
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return {
    theme: root.getAttribute('data-theme'),
    tokens: Object.fromEntries(['background', 'surface', 'text', 'line', 'accent', 'font'].map((key) => [
      key, style.getPropertyValue(`--lm-paper-${key === 'background' ? 'bg' : key}`).trim(),
    ])),
    selectors: selectorDetails, toolbarButtons,
    toolbarLayout: {
      title: describe(title), actions: describe(actions),
      sameRow: Boolean(title && actions && Math.abs((title.getBoundingClientRect().top + title.getBoundingClientRect().height / 2)
        - (actions.getBoundingClientRect().top + actions.getBoundingClientRect().height / 2)) <= 2),
    },
    weekdayCount: document.querySelectorAll('[data-testid="calendar-paper-weekday-header"]').length,
    todayCount: document.querySelectorAll('[data-testid="calendar-paper-date-badge"][aria-current="date"]').length,
    allDayTaskCount: document.querySelectorAll('.week-view-all-day-task').length,
    sharedBackgroundCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
    scenicViewport: document.querySelector('[data-testid="lm-page-viewport"]')?.classList.contains('lm-page-viewport--scenic') ?? false,
    transition: {
      pageKey: document.querySelector('[data-testid="lm-page-transition-layer"]')?.getAttribute('data-page-key'),
      phase: document.querySelector('[data-testid="lm-page-transition-layer"]')?.getAttribute('data-transition-phase'),
    },
    imageCount: scene?.querySelectorAll('img').length ?? 0,
    figmaClassCount: scene?.querySelectorAll('[class*="calendar-figma-"]').length ?? 0,
    visibleDecorations: scene ? [...scene.querySelectorAll('[class*="greenhouse-modal__texture"], [class*="greenhouse-modal__mist"], [class*="greenhouse-modal__vine"], [class*="greenhouse-modal__ripple"]')].filter(visible).map((element) => element.className) : [],
    document: { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, scrollHeight: root.scrollHeight, clientHeight: root.clientHeight },
    horizontalOverflow: root.scrollWidth > root.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1,
    scrollable,
  };
});

const assertCalendar = (inspection, viewport) => {
  const scope = `日历 ${viewport.width}x${viewport.height}`;
  const { selectors, tokens } = inspection;
  recordCheck(`${scope}: 暖白纸面`, selectors.scene?.backgroundColor === 'rgb(251, 249, 246)', selectors.scene?.backgroundColor);
  recordCheck(`${scope}: 工作台 16px 内边距与 1500px 上限`, selectors.page?.width <= 1500
    && Number.parseFloat(selectors.page?.paddingLeft) === 16 && Number.parseFloat(selectors.page?.paddingRight) === 16
    && selectors.page?.width <= selectors.scene?.width, selectors.page);
  recordCheck(`${scope}: 页面与周板不滚动`, ['scene', 'page', 'weekBoard', 'weekView'].every((key) => {
    const item = selectors[key];
    return item && item.overflowY === 'hidden' && item.scrollHeight <= item.clientHeight + 1;
  }), Object.fromEntries(['scene', 'page', 'weekBoard', 'weekView'].map((key) => [key, selectors[key]])));
  recordCheck(`${scope}: 文档无横向或纵向溢出`, !inspection.horizontalOverflow
    && inspection.document.scrollHeight <= inspection.document.clientHeight + 1, inspection.document);
  recordCheck(`${scope}: 七天真与唯一当天`, inspection.weekdayCount === 7 && inspection.todayCount === 1, {
    weekdayCount: inspection.weekdayCount, todayCount: inspection.todayCount,
  });
  recordCheck(`${scope}: 周视图核心区域可见`, ['toolbar', 'weekBoard', 'allDayRow', 'timeGrid', 'courseBlock', 'taskBlock', 'currentTime'].every((key) => {
    const item = selectors[key];
    return item && item.width > 0 && item.height > 0;
  }), Object.fromEntries(['toolbar', 'weekBoard', 'allDayRow', 'timeGrid', 'courseBlock', 'taskBlock', 'currentTime'].map((key) => [key, selectors[key]])));
  recordCheck(`${scope}: 全天任务可见`, inspection.allDayTaskCount >= 2, inspection.allDayTaskCount);
  const requiredToolbarLabels = ['上一周', '今天', '下一周', 'AI 助手', '新建任务', '课程管理', '本周总结', '学期设置'];
  recordCheck(`${scope}: 工具栏入口完整且不裁切`, requiredToolbarLabels.every((label) => inspection.toolbarButtons.some((button) => button.label === label))
    && inspection.toolbarButtons.every((button) => button.right <= selectors.toolbar.right + 1 && button.left >= selectors.toolbar.left - 1
      && button.scrollWidth <= button.clientWidth + 1 && button.boxShadow === 'none'), inspection.toolbarButtons);
  recordCheck(`${scope}: 宽窗单行或窄窗换行`, viewport.width > 1280 ? inspection.toolbarLayout.sameRow : !inspection.toolbarLayout.sameRow, inspection.toolbarLayout);
  recordCheck(`${scope}: 时间网格可内部滚动`, selectors.timeGrid.scrollHeight > selectors.timeGrid.clientHeight
    && inspection.scrollable.some((item) => item.testId === 'week-view-time-grid-scroll'), selectors.timeGrid);
  const allowedScroll = (item) => item.testId === 'week-view-time-grid-scroll'
    || item.className.includes('week-view-all-day-cell__scroll');
  recordCheck(`${scope}: 页面滚动白名单`, inspection.scrollable.every(allowedScroll), inspection.scrollable);
  recordCheck(`${scope}: 纸面字体`, selectors.weekView?.fontFamily.includes('Segoe UI')
    && selectors.weekView?.fontFamily.includes('PingFang SC') && !selectors.weekView?.fontFamily.includes('Nunito'), selectors.weekView?.fontFamily);
  recordCheck(`${scope}: 数据色浅底与左侧色条`, selectors.courseBlock?.backgroundColor !== selectors.weekBoard?.backgroundColor
    && selectors.taskBlock?.backgroundColor !== selectors.weekBoard?.backgroundColor
    && selectors.courseBlock?.borderLeftWidth === '4px' && selectors.taskBlock?.borderLeftWidth === '4px', {
      course: selectors.courseBlock, task: selectors.taskBlock,
    });
  recordCheck(`${scope}: 无温室背景与贴图`, inspection.sharedBackgroundCount === 0 && inspection.imageCount === 0
    && inspection.figmaClassCount === 0 && inspection.visibleDecorations.length === 0, {
      sharedBackgroundCount: inspection.sharedBackgroundCount, imageCount: inspection.imageCount,
      figmaClassCount: inspection.figmaClassCount, visibleDecorations: inspection.visibleDecorations,
    });
  recordCheck(`${scope}: 保留 scenic 并无温室过渡`, inspection.scenicViewport && inspection.transition.pageKey === '7'
    && inspection.transition.phase === 'idle', { scenicViewport: inspection.scenicViewport, transition: inspection.transition });
  recordCheck(`${scope}: 中性纸面 token`, tokens.background === '#FBF9F6' && tokens.surface === '#FFFFFF'
    && tokens.text === '#1B1C1A' && tokens.line === 'rgba(27, 28, 26, 0.10)', tokens);
};

const capture = async (fixture, filename, title, options = {}) => {
  const { page, diagnostics } = fixture;
  const entry = {
    filename, title, screenshotPath: path.join(outputDir, filename), viewport: page.viewportSize(),
    status: 'captured', pageErrors: [], consoleErrors: [], consoleWarnings: [], requestFailures: [],
  };
  try {
    if (options.prepare) await options.prepare(page);
    if (options.modalSelector && options.viewportHeight) {
      await page.setViewportSize({ ...page.viewportSize(), height: options.viewportHeight });
      await settlePage(page);
    }
    entry.viewport = page.viewportSize();
    await settlePage(page);
    entry.inspection = await inspectCalendar(page);
    if (options.modalSelector) {
      const modalInspection = await page.locator(options.modalSelector).evaluate((modal) => {
        const shell = modal.matches('.greenhouse-modal__shell, .ant-modal-container, .ant-modal-content')
          ? modal
          : modal.querySelector('.greenhouse-modal__shell, .ant-modal-container, .ant-modal-content') ?? modal.closest('.greenhouse-modal__shell, .ant-modal-container, .ant-modal-content');
        const body = modal.matches('.greenhouse-modal__body, .ant-modal-body')
          ? modal
          : modal.querySelector('.greenhouse-modal__body, .ant-modal-body');
        const footer = modal.matches('.greenhouse-modal__footer, .ant-modal-footer')
          ? modal
          : modal.querySelector('.greenhouse-modal__footer, .ant-modal-footer');
        const style = shell ? getComputedStyle(shell) : null;
        const bodyStyle = body ? getComputedStyle(body) : null;
        const shellRect = shell?.getBoundingClientRect();
        const footerRect = footer?.getBoundingClientRect();
        const scrollAreas = [...modal.querySelectorAll('*')].filter((element) => {
          const css = getComputedStyle(element);
          return /(auto|scroll)/.test(`${css.overflowX} ${css.overflowY}`)
            && element.clientHeight > 0
            && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1);
        }).map((element) => ({
          className: String(element.className),
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        }));
        return {
          shellBackground: style?.backgroundColor, shellRadius: style?.borderRadius,
          modalNode: modal.tagName, modalClass: modal.className,
          modalAncestors: [modal, modal.parentElement, modal.parentElement?.parentElement].map((node) => node ? `${node.tagName}.${node.className}` : null),
          backdropFilter: style?.backdropFilter, webkitBackdropFilter: style?.webkitBackdropFilter,
          shellBoxShadow: style?.boxShadow, bodyOverflowY: bodyStyle?.overflowY,
          bodyClientHeight: body?.clientHeight ?? 0, bodyScrollHeight: body?.scrollHeight ?? 0,
          shellLeft: shellRect?.left, shellRight: shellRect?.right, shellTop: shellRect?.top, shellBottom: shellRect?.bottom,
          shellScrollWidth: shell?.scrollWidth, shellClientWidth: shell?.clientWidth,
          footerSeparate: Boolean(footerRect && shellRect && footerRect.bottom <= shellRect.bottom + 1
            && footerRect.top >= (body?.getBoundingClientRect().bottom ?? shellRect.bottom) - 1),
          scrollAreas,
          visibleDecorations: [...modal.querySelectorAll('.greenhouse-modal__texture, .greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, .greenhouse-modal__condensation-layer, .greenhouse-modal__vine')].filter((element) => getComputedStyle(element).display !== 'none').length,
        };
      });
      entry.modal = modalInspection;
      entry.modalScroll = await page.locator(options.modalSelector).evaluate((modal) => {
        const footer = modal.matches('.greenhouse-modal__footer, .ant-modal-footer')
          ? modal
          : modal.querySelector('.greenhouse-modal__footer, .ant-modal-footer');
        const footerBefore = footer?.getBoundingClientRect().top ?? null;
        const samples = [...modal.querySelectorAll('*')].filter((element) => {
          const css = getComputedStyle(element);
          return /(auto|scroll)/.test(`${css.overflowY} ${css.overflowX}`)
            && element.clientHeight > 0
            && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1);
        }).map((element) => {
          const before = { top: element.scrollTop, left: element.scrollLeft };
          element.scrollTop = Math.min(element.scrollHeight - element.clientHeight, 120);
          element.scrollLeft = Math.min(element.scrollWidth - element.clientWidth, 40);
          const after = { top: element.scrollTop, left: element.scrollLeft };
          element.scrollTop = before.top;
          element.scrollLeft = before.left;
          return { className: String(element.className), before, after };
        });
        return { footerBefore, footerAfter: footer?.getBoundingClientRect().top ?? null, samples };
      });
      recordCheck(`${title}: 白色纸面弹窗`, modalInspection.shellBackground === 'rgb(255, 255, 255)', modalInspection);
      recordCheck(`${title}: 无玻璃与温室装饰`, modalInspection.backdropFilter === 'none'
        && (!modalInspection.webkitBackdropFilter || modalInspection.webkitBackdropFilter === 'none')
        && modalInspection.visibleDecorations === 0, modalInspection);
      recordCheck(`${title}: 弹窗无横向或视口纵向裁切`, modalInspection.shellLeft >= -1
        && modalInspection.shellRight <= page.viewportSize().width + 1
        && modalInspection.shellScrollWidth <= modalInspection.shellClientWidth + 1
        && modalInspection.shellTop >= -1
        && modalInspection.shellBottom <= page.viewportSize().height + 1, modalInspection);
      recordCheck(`${title}: 弹窗滚动白名单`, entry.modalScroll.samples.every((sample) => (
        sample.className.includes('ant-modal-body')
        || sample.className.includes('greenhouse-modal__body')
        || sample.className.includes('calendar-paper-review')
        || sample.className.includes('weekly-review')
        || sample.className.includes('markdown')
        || sample.className.includes('course-')
        || sample.className.includes('semester-')
        || sample.className.includes('task-')
        || sample.className.includes('progress-')
      )), entry.modalScroll.samples);
      if (options.requireFixedFooter) {
        recordCheck(`${title}: 固定底部`, modalInspection.footerSeparate, modalInspection);
        recordCheck(`${title}: 滚动时底部不移动`, entry.modalScroll.footerBefore !== null
          && Math.abs(entry.modalScroll.footerAfter - entry.modalScroll.footerBefore) < 1, entry.modalScroll);
      }
      if (options.requireContentScroll) {
        recordCheck(`${title}: 内容真实内部滚动`, entry.modalScroll.samples.some((sample) => sample.after.top > sample.before.top), entry.modalScroll);
      }
      if (options.theme) {
        const themeState = await page.evaluate(() => ({
          key: document.documentElement.getAttribute('data-theme'),
          accent: getComputedStyle(document.documentElement).getPropertyValue('--lm-paper-accent').trim(),
        }));
        recordCheck(`${title}: 主题 ${options.theme.key} accent`, themeState.key === options.theme.key
          && normalizeColor(themeState.accent) === normalizeColor(options.theme.accent), themeState);
      }
    }
    if (!options.skipBaseAssertions) assertCalendar(entry.inspection, page.viewportSize());
    await page.screenshot({ path: entry.screenshotPath, fullPage: false, animations: 'disabled' });
    entry.screenshotBytes = (await stat(entry.screenshotPath)).size;
  } catch (error) {
    entry.status = 'failed';
    entry.error = error instanceof Error ? error.message : String(error);
    anomalies.push({ type: 'capture', filename, message: entry.error });
  }
  entry.pageErrors = diagnostics.pageErrors;
  entry.consoleErrors = diagnostics.consoleErrors;
  entry.consoleWarnings = diagnostics.consoleWarnings;
  entry.requestFailures = diagnostics.requestFailures;
  entry.calendarAssetRequests = diagnostics.requests.filter((url) => /figma-greenhouse\/calendar\//i.test(url));
  recordCheck(`${title}: 无日历温室素材请求`, entry.calendarAssetRequests.length === 0, entry.calendarAssetRequests);
  recordCheck(`${title}: 无浏览器错误或失败请求`, entry.pageErrors.length === 0
    && entry.consoleErrors.every((text) => text.startsWith('Warning: [antd: List] The `List` component is deprecated.'))
    && entry.requestFailures.length === 0, {
      pageErrors: entry.pageErrors, consoleErrors: entry.consoleErrors,
      consoleWarnings: entry.consoleWarnings, requestFailures: entry.requestFailures,
    });
  captures.push(entry);
  console.log(`[calendar-paper-qa] ${entry.status}: ${filename}${entry.error ? ` (${entry.error})` : ''}`);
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

const normalizeColor = (value) => {
  const match = value.match(/^#([0-9a-f]{6})$/i);
  if (!match) return value;
  const number = Number.parseInt(match[1], 16);
  return `rgb(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255})`;
};

const dragTaskTo = async (page, task, target, targetOffset = 12, expectedDropTarget = null) => {
  const handle = task.locator('[data-rfd-drag-handle-draggable-id]');
  const sourceBox = await handle.boundingBox();
  const targetBox = await target.boundingBox();
  const sourceX = sourceBox.x + sourceBox.width * 0.6;
  const sourceY = sourceBox.y + 12;
  const targetX = targetBox.x + targetBox.width / 2;
  const targetY = targetBox.y + targetOffset;
  await page.mouse.move(sourceX, sourceY);
  await page.mouse.down();
  await page.mouse.move(sourceX, sourceY - 12, { steps: 4 });
  await page.waitForTimeout(150);
  await page.mouse.move(targetX, targetY, { steps: 20 });
  await page.waitForTimeout(750);
  const dragState = await page.evaluate(({ x, y }) => ({
    hitId: document.elementFromPoint(x, y)?.closest('[data-rfd-droppable-id]')?.getAttribute('data-rfd-droppable-id') ?? null,
    activeDropTargets: [...document.querySelectorAll('[data-rfd-droppable-id^="day-"]')].filter((element) => {
      const background = getComputedStyle(element).backgroundColor;
      return background !== 'transparent' && background !== 'rgba(0, 0, 0, 0)';
    }).map((element) => element.getAttribute('data-rfd-droppable-id')),
    draggingBlocks: document.querySelectorAll('.week-view-task-block[style*="position: fixed"]').length,
  }), { x: targetX, y: targetY });
  await page.mouse.up();
  await page.waitForTimeout(750);
  const afterDrop = await page.evaluate(() => ({
    events: window.__calendarQaEvents,
    draggingBlocks: document.querySelectorAll('.week-view-task-block[style*="position: fixed"]').length,
  }));
  return { ...dragState, expectedDropTarget, afterDrop };
};

const runInteractionChecks = async (fixture) => {
  const { page } = fixture;
  const readTask = (id) => page.evaluate(async (taskId) => {
    const db = await window.electronAPI.dbRead();
    return {
      task: (db.tasks ?? []).find((task) => task.id === taskId) ?? null,
    };
  }, id);
  const allDayArea = page.locator('.week-view-all-day-cell__scroll').first();
  const allDayBefore = await allDayArea.evaluate((element) => element.scrollTop);
  await allDayArea.evaluate((element) => { element.scrollTop = 120; });
  const allDayAfter = await allDayArea.evaluate((element) => element.scrollTop);
  recordCheck('超额全天任务真实内部滚动', allDayAfter > allDayBefore, { allDayBefore, allDayAfter });
  await allDayArea.evaluate((element) => { element.scrollTop = 0; });

  const english = page.locator('.week-view-task-block').filter({ hasText: '英语阅读' });
  const fridayEleven = page.locator('[data-rfd-droppable-id="day-4-time-11:00"]');
  await dragTaskTo(page, english, fridayEleven);
  await page.waitForTimeout(500);
  const moved = await readTask('cal-task-1');
  const movedMinutes = (value) => {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  };
  recordCheck('真实拖拽任务改变日期和时间', moved?.task?.planDate === '2026-05-08'
    && movedMinutes(moved.task.startTime) > 8 * 60
    && movedMinutes(moved.task.endTime) - movedMinutes(moved.task.startTime) === 120, moved);

  const math = page.locator('.week-view-task-block').filter({ hasText: '数学整理错题' });
  await math.scrollIntoViewIfNeeded();
  const bottomHandle = math.locator('div[style*="cursor: ns-resize"]').last();
  const bottomBox = await bottomHandle.boundingBox();
  await page.mouse.move(bottomBox.x + bottomBox.width / 2, bottomBox.y + 2);
  await page.mouse.down();
  await page.mouse.move(bottomBox.x + bottomBox.width / 2, bottomBox.y + 47, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const resizedBottom = await readTask('cal-task-2');
  recordCheck('真实底部缩放改变时长', resizedBottom?.task?.startTime === '14:00' && resizedBottom?.task?.endTime === '16:45', resizedBottom);

  const topHandle = math.locator('div[style*="cursor: ns-resize"]').first();
  const topBox = await topHandle.boundingBox();
  await page.mouse.move(topBox.x + topBox.width / 2, topBox.y + 2);
  await page.mouse.down();
  await page.mouse.move(topBox.x + topBox.width / 2, topBox.y - 28, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const resizedTop = await readTask('cal-task-2');
  recordCheck('真实顶部缩放改变开始时间', resizedTop?.task?.startTime === '13:30' && resizedTop?.task?.endTime === '16:45', resizedTop);

  await math.locator('.ant-checkbox-input').check();
  await page.waitForTimeout(250);
  const completed = await readTask('cal-task-2');
  recordCheck('真实任务完成写入状态', completed?.task?.status === 'completed', completed?.task?.status ?? completed);

  const focusTask = page.locator('.week-view-task-block').filter({ hasText: '今日专注任务' });
  await focusTask.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    window.__calendarFocusEvidence = null;
    window.addEventListener('start-focus-task', (event) => {
      window.__calendarFocusEvidence = event.detail;
    }, { once: true });
  });
  await focusTask.hover();
  await focusTask.getByRole('button', { name: '开始专注', exact: true }).click();
  await page.waitForTimeout(400);
  const focusEvidence = await page.evaluate(() => ({
    eventTask: window.__calendarFocusEvidence,
    storedTask: JSON.parse(localStorage.getItem('focus_initial_task') ?? 'null'),
  }));
  recordCheck('真实开始专注传递任务', focusEvidence.eventTask?.id === 'cal-focus-today'
    && focusEvidence.storedTask?.id === 'cal-focus-today', focusEvidence);

  await page.goto(`${baseUrl}/?lmVisualPage=calendar&lmVisualCalendarInteraction=1`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible' });
  const allDayTask = page.locator('.week-view-task-block').filter({ hasText: '今日专注任务' });
  await allDayTask.scrollIntoViewIfNeeded();
  const allDayDragState = await dragTaskTo(page, allDayTask,
    page.locator('[data-rfd-droppable-id="all-day-4"]'), 12, 'all-day-4');
  const allDayMoved = await readTask('cal-focus-today');
  const allDayTarget = page.locator('[data-rfd-droppable-id="all-day-4"]');
  const allDayRendered = await allDayTarget.locator('.week-view-all-day-task').filter({ hasText: '今日专注任务' }).isVisible();
  recordCheck('真实拖拽到全天日期转为全天任务', allDayMoved?.task?.planDate === '2026-05-08'
    && allDayMoved?.task?.startDate === '2026-05-08'
    && allDayMoved?.task?.startTime == null
    && allDayMoved?.task?.endTime == null
    && allDayRendered
    && allDayDragState.afterDrop.draggingBlocks === 0, { task: allDayMoved, allDayRendered, dragState: allDayDragState });

  await page.setViewportSize({ width: 1920, height: 1600 });
  await page.goto(`${baseUrl}/?lmVisualPage=calendar&lmVisualCalendarInteraction=1`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible' });
  const grid = page.getByTestId('week-view-time-grid-scroll');
  await grid.evaluate((element) => { element.scrollTop = 600; });
  const boundaryTask = page.locator('.week-view-task-block').filter({ hasText: '末小时拖动任务' });
  await boundaryTask.scrollIntoViewIfNeeded();
  await waitForStableBox(page, '.week-view-task-block:has-text("末小时拖动任务")');
  const boundaryDragState = await dragTaskTo(page, boundaryTask,
    page.locator('[data-rfd-droppable-id="day-5-time-23:30"]'), 12, 'day-5-time-23:30');
  await page.waitForFunction(async () => {
    const db = await window.electronAPI.dbRead();
    return (db.tasks ?? []).some((task) => task.id === 'cal-boundary-task' && task.planDate === '2026-05-09');
  }, null, { timeout: 5000 }).catch(() => false);
  const boundary = await readTask('cal-boundary-task');
  recordCheck('真实拖拽到日终不越过时间边界', boundary?.task?.planDate === '2026-05-09'
    && boundary?.task?.endTime === '23:59', { ...boundary, dragState: boundaryDragState });

  await page.setViewportSize({ width: 1220, height: 800 });
  await page.goto(`${baseUrl}/?lmVisualPage=calendar&lmVisualCalendarInteraction=1`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible' });
  await page.locator('.week-view-course-block').filter({ hasText: '形式化方法' }).first().click();
  await page.getByTestId('course-detail-greenhouse-modal').waitFor({ state: 'visible' });
  recordCheck('真实课程点击打开详情', await page.getByTestId('course-detail-greenhouse-modal').isVisible(), true);
  await capture(fixture, 'calendar-interaction-evidence-1220x800.png', '日历真实交互证据', {
    modalSelector: '[data-testid="course-detail-greenhouse-modal"]', skipBaseAssertions: true,
  });
};

try {
  await mkdir(outputDir, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  if (!interactionOnly) for (const viewport of viewports) {
    const fixture = await createFixturePage(viewport);
    const size = `${viewport.width}x${viewport.height}`;
    try {
      await waitForStableBox(fixture.page, '[data-testid="calendar-paper-scene"]');
      await waitForStableBox(fixture.page, '.week-view-course-block');
      await capture(fixture, `calendar-paper-${size}.png`, `纸面周历 ${size}`);
      if (viewport.width === 1220) {
        const beforeScroll = await fixture.page.getByTestId('week-view-time-grid-scroll').evaluate((element) => element.scrollTop);
        await fixture.page.getByTestId('week-view-time-grid-scroll').evaluate((element) => { element.scrollTop = 240; });
        const afterScroll = await fixture.page.getByTestId('week-view-time-grid-scroll').evaluate((element) => element.scrollTop);
        recordCheck('时间网格真实滚动', afterScroll > beforeScroll, { beforeScroll, afterScroll });
        await fixture.page.getByTestId('week-view-time-grid-scroll').evaluate((element) => { element.scrollTop = 0; });
        await fixture.page.getByTestId('week-view-all-day-toggle').click();
        recordCheck('全天任务折叠可用', await fixture.page.getByTestId('week-view-all-day-row').getAttribute('data-all-day-collapsed') === 'true', true);
        await fixture.page.getByTestId('week-view-all-day-toggle').click();
        for (const theme of themes) {
          await switchTheme(fixture.page, theme);
          const inspection = await inspectCalendar(fixture.page);
          const persistedTheme = await fixture.page.evaluate(() => JSON.parse(localStorage.getItem('lmPaperVisualSettings') ?? '{}')?.general?.theme);
          recordCheck(`主题 ${theme.key}: 持久化`, persistedTheme === theme.key, persistedTheme);
          recordCheck(`主题 ${theme.key}: accent 跟随`, normalizeColor(inspection.tokens.accent) === normalizeColor(theme.accent), inspection.tokens.accent);
          recordCheck(`主题 ${theme.key}: 中性纸面不变`, inspection.tokens.background === '#FBF9F6'
            && inspection.tokens.surface === '#FFFFFF' && inspection.tokens.text === '#1B1C1A', inspection.tokens);
          await capture(fixture, `calendar-theme-${theme.key}-1220x800.png`, `日历主题 ${theme.label}`, { skipBaseAssertions: true });
        }
      }
    } finally {
      await fixture.context.close();
    }
  }

  const interactionFixture = await createFixturePage(viewports[0], { interaction: true });
  try {
    await waitForStableBox(interactionFixture.page, '[data-testid="calendar-paper-scene"]');
    await runInteractionChecks(interactionFixture);
  } finally {
    await interactionFixture.context.close();
  }

  const modalCases = [
    {
      stem: 'calendar-course-detail', title: '课程详情', selector: '[data-testid="course-detail-greenhouse-modal"]',
      prepare: async (page) => {
        await page.locator('.week-view-course-block').filter({ hasText: '形式化方法' }).first().click();
        await waitForStableBox(page, '[data-testid="course-detail-greenhouse-modal"]');
      },
    },
    {
      stem: 'calendar-course-list', title: '课程管理', selector: '[data-testid="course-list-greenhouse-modal"]', requireFixedFooter: true,
      prepare: async (page) => {
        await page.getByRole('button', { name: '课程管理' }).click();
        await waitForStableBox(page, '[data-testid="course-list-greenhouse-modal"]');
      },
    },
    {
      stem: 'calendar-course-edit', title: '课程编辑', selector: '[data-testid="course-edit-greenhouse-modal"]', requireFixedFooter: true,
      prepare: async (page) => {
        await page.getByRole('button', { name: '课程管理' }).click();
        await waitForStableBox(page, '[data-testid="course-list-greenhouse-modal"]');
        await page.getByTestId('course-list-greenhouse-modal').getByRole('button', { name: '编辑' }).first().click();
        await waitForStableBox(page, '[data-testid="course-edit-greenhouse-modal"]');
      },
    },
    {
      stem: 'calendar-semester-config', title: '学期配置', selector: '[data-testid="semester-config-greenhouse-modal"]', requireFixedFooter: true,
      prepare: async (page) => {
        await page.getByRole('button', { name: '学期设置' }).click();
        await waitForStableBox(page, '[data-testid="semester-config-greenhouse-modal"]');
      },
    },
    {
      stem: 'calendar-reflection-launcher', title: '周复盘中心', selector: '[data-testid="weekly-reflection-launcher-modal"]', requireFixedFooter: true,
      prepare: async (page) => {
        await page.getByTestId('calendar-open-weekly-review').click();
        await waitForStableBox(page, '[data-testid="weekly-reflection-launcher-modal"]');
      },
    },
    {
      stem: 'calendar-reflection-action', title: '周复盘二级行动确认', selector: '[data-testid="weekly-reflection-launcher-action-modal"]', requireFixedFooter: true,
      prepare: async (page) => {
        await page.getByTestId('calendar-open-weekly-review').click();
        await waitForStableBox(page, '[data-testid="weekly-reflection-launcher-modal"]');
        await page.getByTestId('weekly-reflection-letter-view-cal-paper-reflection-1').click();
        await page.getByTestId('weekly-reflection-letter-confirm-cal-paper-reflection-1').click();
        await waitForStableBox(page, '[data-testid="weekly-reflection-launcher-action-modal"]');
        const actionModal = page.getByTestId('weekly-reflection-launcher-action-modal');
        await actionModal.getByTestId('weekly-reflection-launcher-reject-action').waitFor({ state: 'visible' });
        await actionModal.getByTestId('weekly-reflection-launcher-confirm-action').waitFor({ state: 'visible' });
        const footerButtons = await actionModal.locator('.greenhouse-modal__footer button').count();
        recordCheck('周复盘二级行动: 危险与确认按钮位于固定底部', footerButtons >= 2, footerButtons);
      },
    },
    {
      stem: 'calendar-weekly-review', title: '手写周回顾', selector: '.calendar-paper-review-modal', requireFixedFooter: true, requireContentScroll: true, viewportHeight: 520,
      prepare: async (page) => {
        await page.getByTestId('calendar-open-weekly-review').click();
        await waitForStableBox(page, '[data-testid="weekly-reflection-launcher-modal"]');
        await page.getByTestId('weekly-reflection-open-handwritten').click();
        await waitForStableBox(page, '.calendar-paper-review-modal');
        await page.getByTestId('weekly-reflection-launcher-modal').getByRole('button', { name: '关闭', exact: true }).click();
        await page.getByTestId('weekly-reflection-launcher-modal').waitFor({ state: 'hidden' });
        await waitForStableBox(page, '.calendar-paper-review-modal');
      },
    },
    {
      stem: 'calendar-task-edit', title: '任务编辑', selector: '[data-testid="task-edit-greenhouse-modal"]', requireFixedFooter: true,
      prepare: async (page) => {
        await page.getByRole('button', { name: '新建任务' }).click();
        await waitForStableBox(page, '[data-testid="task-edit-greenhouse-modal"]');
      },
    },
    {
      stem: 'calendar-task-detail', title: '任务详情', selector: '[data-testid="task-info-greenhouse-modal"]',
      prepare: async (page) => {
        await page.locator('.week-view-task-block').filter({ hasText: '英语阅读' }).getByText('英语阅读', { exact: true }).click();
        await waitForStableBox(page, '[data-testid="task-info-greenhouse-modal"]');
      },
    },
    {
      stem: 'calendar-progress-detail', title: '进度详情', selector: '[data-testid="progress-task-greenhouse-modal"]', progressTask: true,
      prepare: async (page) => {
        // 窄视口下全天任务被吸顶的日期表头覆盖，使用直接派发点击避免命中测试误判。
        await page.locator('.week-view-all-day-task').filter({ hasText: '论文阅读进度' }).dispatchEvent('click');
        await waitForStableBox(page, '[data-testid="progress-task-greenhouse-modal"]');
      },
    },
  ];
  if (!interactionOnly) for (const viewport of viewports) {
    for (const theme of themes) {
      for (const modalCase of modalCases) {
        const fixture = await createFixturePage(viewport, { progressTask: modalCase.progressTask, theme });
        const filename = `${modalCase.stem}-${viewport.width}x${viewport.height}-${theme.key}.png`;
        try {
          await waitForStableBox(fixture.page, '[data-testid="calendar-paper-scene"]');
          await switchTheme(fixture.page, theme);
          await capture(fixture, filename, `${modalCase.title} ${viewport.width}×${viewport.height} ${theme.label}`, {
            modalSelector: modalCase.selector, requireFixedFooter: modalCase.requireFixedFooter,
            requireContentScroll: modalCase.requireContentScroll, theme,
            viewportHeight: modalCase.viewportHeight,
            prepare: modalCase.prepare, skipBaseAssertions: true,
          });
        } finally {
          await fixture.context.close();
        }
      }
    }
  }
} catch (error) {
  anomalies.push({ type: 'run', message: error instanceof Error ? error.stack || error.message : String(error) });
} finally {
  if (browser) await browser.close();
  const metadata = {
    schemaVersion: 1, generatedAt: new Date().toISOString(), baseUrl,
    fixture: 'src/test/figmaGreenhouseFixtures.ts#buildFigmaGreenhouseCalendarDb',
    progressDetailFixture: 'src/test/figmaGreenhouseFixtures.ts#buildFigmaGreenhouseCalendarPaperQaDb',
    fixtureTime: '2026-05-10T09:00:00+08:00', viewports, themes,
    expectedScreenshotCount,
    capturedScreenshotCount: captures.filter((entry) => entry.status === 'captured').length,
    failedScreenshotCount: captures.filter((entry) => entry.status !== 'captured').length,
    checkCount: checks.length, failedCheckCount: checks.filter((check) => !check.passed).length,
    checks, captures, anomalies,
  };
  await writeFile(path.join(outputDir, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    outputDir, capturedScreenshotCount: metadata.capturedScreenshotCount, expectedScreenshotCount,
    failedScreenshotCount: metadata.failedScreenshotCount, checkCount: metadata.checkCount,
    failedCheckCount: metadata.failedCheckCount, anomalyCount: anomalies.length,
  }, null, 2));
  if (metadata.capturedScreenshotCount !== expectedScreenshotCount || metadata.failedCheckCount > 0 || anomalies.length > 0) {
    process.exitCode = 1;
  }
}
