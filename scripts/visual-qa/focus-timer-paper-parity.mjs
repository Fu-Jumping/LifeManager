import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/focus-timer-paper');

const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
];
const themes = [
  { key: 'emerald', accent: '#2A8851' },
  { key: 'sunrise', accent: '#D98B16' },
  { key: 'sunset', accent: '#7950C9' },
  { key: 'mist', accent: '#5E6C7D' },
  { key: 'sky', accent: '#1688BE' },
];

const checks = [];
const captures = [];
const anomalies = [];

const recordCheck = (name, passed, evidence) => {
  checks.push({ name, passed: Boolean(passed), evidence });
  if (!passed) anomalies.push({ type: 'contract', name, evidence });
};

const createFixture = async (viewport, options = {}) => {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(({ theme, empty }) => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    const today = '2026-06-20';
    const state = {
      tasks: empty ? [] : [
        {
          id: 'focus-qa-task-1',
          title: '整理论文实验数据',
          status: 'todo',
          planDate: today,
          createdAt: `${today}T08:00:00+08:00`,
          updatedAt: `${today}T08:00:00+08:00`,
        },
        {
          id: 'focus-qa-task-2',
          title: '完成产品评审纪要',
          status: 'todo',
          planDate: today,
          createdAt: `${today}T08:00:00+08:00`,
          updatedAt: `${today}T08:00:00+08:00`,
        },
      ],
      habits: empty ? [] : [
        {
          id: 'focus-qa-habit-1',
          title: '阅读',
          type: 'time',
          goal: 30,
          unit: '分钟',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: `${today}T08:00:00+08:00`,
        },
      ],
      habitRecords: [],
      focusLogs: empty ? [] : [
        {
          id: 'focus-qa-log-1',
          date: '2026-06-19',
          startTime: '09:00',
          endTime: '09:25',
          duration: 25,
          tag: '专注记录一',
        },
      ],
      progressRecords: [],
      journals: {},
      settings: {
        general: { theme },
        focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
      },
    };
    window.electronAPI = {
      getStartupSnapshot: () => ({ showSplashScreen: false }),
      dbRead: async () => ({ ...state }),
      dbUpdate: async (key, value) => {
        state[key] = value;
        return { ...state };
      },
      setWindowFullscreen: async () => true,
      authorizeMediaPaths: async () => [],
      selectMedia: async () => ({ canceled: true, filePaths: [], baseDir: null }),
    };
  }, { theme: options.theme || 'emerald', empty: Boolean(options.empty) });
  const page = await context.newPage();
  const diagnostics = { pageErrors: [], consoleErrors: [], requestFailures: [], requests: [] };
  page.on('pageerror', (error) => diagnostics.pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.consoleErrors.push(message.text());
  });
  page.on('requestfailed', (request) => diagnostics.requestFailures.push(
    `${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`,
  ));
  page.on('request', (request) => diagnostics.requests.push(request.url()));
  await page.clock.install({ time: new Date('2026-06-20T09:00:00+08:00') });
  await page.goto(`${baseUrl}/?lmVisualPage=paper`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByTestId('sidebar-nav-3').click();
  await page.getByTestId('focus-greenhouse-scene').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(260);
  return { context, page, diagnostics };
};

const settle = async (page) => {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(200);
};

const inspectFocus = (page) => page.evaluate(() => {
  const box = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
  };
  const style = (element) => {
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
      fontFamily: computed.fontFamily,
      fontSize: computed.fontSize,
      overflowY: computed.overflowY,
      visibility: computed.visibility,
    };
  };
  const scene = document.querySelector('[data-testid="focus-greenhouse-scene"]');
  const content = document.querySelector('.focus-greenhouse-scene__content');
  const mainCard = document.querySelector('[data-testid="focus-main-card"]');
  const time = document.querySelector('.focus-main-card__time');
  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  return {
    scene: style(scene),
    sceneBox: box(scene),
    contentBox: box(content),
    contentColumns: content ? getComputedStyle(content).gridTemplateColumns : '',
    mainCard: style(mainCard),
    mainCardBox: box(mainCard),
    time: style(time),
    timeBox: box(time),
    timeText: time?.textContent?.trim() ?? '',
    timeOverflow: time ? { clientWidth: time.clientWidth, scrollWidth: time.scrollWidth } : null,
    accent: rootStyle.getPropertyValue('--lm-paper-accent').trim(),
    pageOverflow: {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      scrollHeight: root.scrollHeight,
      clientHeight: root.clientHeight,
    },
    viewportOverflow: viewport ? getComputedStyle(viewport).overflowY : '',
    panel: style(document.querySelector('[data-testid="focus-settings-popover"]')),
    modal: style(document.querySelector('[data-testid="supplementary-focus-greenhouse-modal"]'))
      || style(document.querySelector('[data-testid="focus-record-detail-greenhouse-modal"]')),
    fullscreen: style(document.querySelector('[data-testid="focus-fullscreen-scene"]')),
    sharedGreenhouseCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
    backdropFilterCount: Array.from(document.querySelectorAll('[data-testid="focus-greenhouse-scene"] *'))
      .filter((element) => getComputedStyle(element).backdropFilter !== 'none').length,
    imgCount: document.querySelectorAll('[data-testid="focus-greenhouse-scene"] img').length,
    chineseFontCheck: {
      noto: document.fonts.check('15px "PingFang SC"', '专注时刻'),
      yahei: document.fonts.check('15px "Microsoft YaHei"', '专注时刻'),
    },
  };
});

const capture = async (fixture, filename, title, scope) => {
  await settle(fixture.page);
  const inspection = await inspectFocus(fixture.page);
  await fixture.page.screenshot({
    path: path.join(outputDir, filename),
    fullPage: false,
    animations: 'disabled',
  });
  captures.push({ filename, title, scope, inspection });
  // Vite 开发态的 `?import` / `?url` 是模块 URL 解析请求，不是实际加载的图片；只阻断真实资源请求。
  const forbidden = fixture.diagnostics.requests.filter((url) => /figma-greenhouse[\\/]focus/i.test(url)
    && !/[?&](import|url)(?:=|&|$)/i.test(url));
  recordCheck(`${scope}: 无专注温室素材请求`, forbidden.length === 0, forbidden);
  recordCheck(`${scope}: 页面与控制台无错误`,
    fixture.diagnostics.pageErrors.length === 0
      && fixture.diagnostics.consoleErrors.length === 0
      && fixture.diagnostics.requestFailures.length === 0,
    fixture.diagnostics);
  return inspection;
};

const assertPaperBasics = (inspection, scope) => {
  recordCheck(`${scope}: 暖白纸面铺满`, inspection.scene.backgroundColor === 'rgb(251, 249, 246)', inspection.scene);
  recordCheck(`${scope}: 纸面淡入动画`, inspection.scene.animationName === 'focus-paper-enter'
    && inspection.scene.animationDuration === '0.18s', inspection.scene);
  recordCheck(`${scope}: 主卡白底 12px 无静态阴影`, inspection.mainCard.backgroundColor === 'rgb(255, 255, 255)'
    && inspection.mainCard.borderRadius === '12px'
    && inspection.mainCard.boxShadow === 'none'
    && inspection.mainCard.backdropFilter === 'none', inspection.mainCard);
  recordCheck(`${scope}: 计时数字近黑等宽且不截断`, inspection.time.color === 'rgb(27, 28, 26)'
    && /JetBrains Mono|Roboto Mono|monospace/.test(inspection.time.fontFamily)
    && inspection.timeOverflow.scrollWidth <= inspection.timeOverflow.clientWidth + 1,
  { time: inspection.time, overflow: inspection.timeOverflow, text: inspection.timeText });
  recordCheck(`${scope}: 无横向裁切与页面纵向滚动`,
    inspection.pageOverflow.scrollWidth <= inspection.pageOverflow.clientWidth + 1
      && inspection.viewportOverflow === 'hidden', inspection.pageOverflow);
  recordCheck(`${scope}: 无共享温室背景`, inspection.sharedGreenhouseCount === 0, inspection.sharedGreenhouseCount);
  recordCheck(`${scope}: 无玻璃模糊层与温室图片`, inspection.backdropFilterCount === 0 && inspection.imgCount === 0,
    { backdropFilterCount: inspection.backdropFilterCount, imgCount: inspection.imgCount });
  recordCheck(`${scope}: 中文纸面字体可用`, inspection.chineseFontCheck.noto || inspection.chineseFontCheck.yahei,
    inspection.chineseFontCheck);
};

let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });

  for (const viewport of viewports) {
    const size = `${viewport.width}x${viewport.height}`;
    const fixture = await createFixture(viewport);
    const main = await capture(fixture, `focus-main-${size}.png`, `专注主界面 ${size}`, `主界面 ${size}`);
    assertPaperBasics(main, `主界面 ${size}`);
    recordCheck(`主界面 ${size}: 16px 轨道与最大 1500`, main.contentBox.width <= 1500
      && main.contentBox.x >= 15.5, main.contentBox);

    await fixture.page.getByTitle('显示设置').click();
    await fixture.page.getByTestId('focus-settings-popover').waitFor({ state: 'visible' });
    const display = await capture(fixture, `focus-display-panel-${size}.png`, `显示设置面板 ${size}`, `显示设置 ${size}`);
    recordCheck(`显示设置 ${size}: 纸面浮层`, display.panel.backgroundColor === 'rgb(255, 255, 255)'
      && display.panel.borderRadius === '12px' && display.panel.backdropFilter === 'none', display.panel);
    await fixture.page.keyboard.press('Escape');

    await fixture.page.getByTitle('背景音设置').click();
    await fixture.page.getByTestId('focus-settings-popover').waitFor({ state: 'visible' });
    const audio = await capture(fixture, `focus-audio-panel-${size}.png`, `音频设置面板 ${size}`, `音频设置 ${size}`);
    recordCheck(`音频设置 ${size}: 纸面浮层`, audio.panel.backgroundColor === 'rgb(255, 255, 255)'
      && audio.panel.backdropFilter === 'none', audio.panel);
    await fixture.page.keyboard.press('Escape');

    await fixture.page.getByTitle('背景图设置').click();
    await fixture.page.getByTestId('focus-settings-popover').waitFor({ state: 'visible' });
    const background = await capture(fixture, `focus-background-panel-${size}.png`, `背景设置面板 ${size}`, `背景设置 ${size}`);
    recordCheck(`背景设置 ${size}: 纸面浮层`, background.panel.backgroundColor === 'rgb(255, 255, 255)'
      && background.panel.backdropFilter === 'none', background.panel);
    await fixture.page.keyboard.press('Escape');

    await fixture.page.getByRole('button', { name: '补录今日专注记录' }).click();
    await fixture.page.getByTestId('supplementary-focus-greenhouse-modal').waitFor({ state: 'visible' });
    const manual = await capture(fixture, `focus-manual-modal-${size}.png`, `补录弹窗 ${size}`, `补录弹窗 ${size}`);
    recordCheck(`补录弹窗 ${size}: 纸面弹窗`, manual.modal && manual.modal.backgroundColor === 'rgb(255, 255, 255)'
      && manual.modal.backdropFilter === 'none'
      && (manual.modal.borderRadius === '16px' || manual.modal.borderRadius === '12px'), manual.modal);
    const saveButtonCount = await fixture.page.locator(
      '[data-testid="supplementary-focus-greenhouse-modal"] .greenhouse-modal__footer button',
    ).count();
    recordCheck(`补录弹窗 ${size}: 固定底部按钮保留`, saveButtonCount > 0, saveButtonCount);
    await fixture.page.keyboard.press('Escape');
    await fixture.page.getByTestId('supplementary-focus-greenhouse-modal').waitFor({ state: 'hidden' });

    await fixture.page.getByTestId('focus-recent-record').first().click();
    await fixture.page.getByTestId('focus-record-detail-greenhouse-modal').waitFor({ state: 'visible' });
    const detail = await capture(fixture, `focus-record-detail-modal-${size}.png`, `记录详情弹窗 ${size}`, `记录详情 ${size}`);
    recordCheck(`记录详情弹窗 ${size}: 纸面弹窗`, detail.modal && detail.modal.backdropFilter === 'none', detail.modal);
    await fixture.page.keyboard.press('Escape');
    await fixture.page.getByTestId('focus-record-detail-greenhouse-modal').waitFor({ state: 'hidden' });

    await fixture.page.getByTitle('进入全屏').click();
    await fixture.page.getByTestId('focus-fullscreen-scene').waitFor({ state: 'visible' });
    await fixture.page.waitForTimeout(400);
    const fullscreen = await capture(fixture, `focus-fullscreen-${size}.png`, `全屏沉浸 ${size}`, `全屏 ${size}`);
    recordCheck(`全屏 ${size}: 暖白纸面`, fullscreen.fullscreen.backgroundColor === 'rgb(251, 249, 246)'
      && fullscreen.fullscreen.backdropFilter === 'none', fullscreen.fullscreen);

    await fixture.context.close();
  }

  for (const theme of themes) {
    const fixture = await createFixture(viewports[0], { theme: theme.key });
    const inspection = await capture(fixture, `focus-theme-${theme.key}.png`, `五主题 ${theme.key}`, `主题 ${theme.key}`);
    recordCheck(`主题 ${theme.key}: accent 跟随`, inspection.accent === theme.accent, {
      expected: theme.accent, actual: inspection.accent,
    });
    recordCheck(`主题 ${theme.key}: 中性纸面不变`, inspection.scene.backgroundColor === 'rgb(251, 249, 246)'
      && inspection.mainCard.backgroundColor === 'rgb(255, 255, 255)'
      && inspection.time.color === 'rgb(27, 28, 26)', {
      scene: inspection.scene.backgroundColor,
      card: inspection.mainCard.backgroundColor,
      time: inspection.time.color,
    });
    await fixture.context.close();
  }
} catch (error) {
  anomalies.push({ type: 'run', message: error instanceof Error ? error.stack || error.message : String(error) });
} finally {
  if (browser) await browser.close();
  const expectedScreenshotCount = viewports.length * 7 + themes.length;
  const metadata = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baseUrl,
    expectedScreenshotCount,
    capturedScreenshotCount: captures.length,
    checkCount: checks.length,
    failedCheckCount: checks.filter((entry) => !entry.passed).length,
    checks,
    captures,
    anomalies,
  };
  await mkdir(outputDir, { recursive: true });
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
