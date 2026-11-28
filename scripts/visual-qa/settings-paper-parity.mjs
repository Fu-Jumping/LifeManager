import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/settings-paper');
const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
];
const themes = [
  { key: 'emerald', label: '翠叶', accent: 'rgb(42, 136, 81)' },
  { key: 'sunrise', label: '朝阳', accent: 'rgb(217, 139, 22)' },
  { key: 'sunset', label: '暮光', accent: 'rgb(121, 80, 201)' },
  { key: 'mist', label: '晨雾', accent: 'rgb(94, 108, 125)' },
  { key: 'sky', label: '晴空', accent: 'rgb(22, 136, 190)' },
];
const tabCases = [
  { key: 'profile', label: '基础设置' },
  { key: 'display', label: '显示设置' },
  { key: 'focus', label: '专注设置' },
  { key: 'ai', label: 'AI 助手' },
  { key: 'data', label: '数据设置' },
];
const expectedScreenshotCount = 23;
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
  await locator.waitFor({ state: 'visible', timeout: 30_000 });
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
        window.setTimeout(finish, 1500);
      })));
  });
  await page.waitForTimeout(200);
};

const createFixturePage = async (viewport) => {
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
    const storageKey = 'lmSettingsPaperVisualSettings';
    let currentSettings = null;
    window.electronAPI = {
      dbRead: async () => ({
        tasks: [],
        habits: [],
        habitRecords: [],
        focusLogs: [],
        journals: {},
        dailyStats: [],
        courses: [],
        semesters: [],
        sleepRecords: [],
        dietRecords: [],
        waterRecords: [],
        settings: currentSettings ?? undefined,
      }),
      dbUpdate: async (key, value) => {
        if (key === 'settings') {
          currentSettings = value;
          localStorage.setItem(storageKey, JSON.stringify(value));
        }
        return {};
      },
      syncStateRead: async () => ({
        deviceId: 'settings-paper-fixture',
        syncEnabled: false,
        pendingOutboxCount: 0,
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        serverConfigured: false,
        authPhase: 'empty',
      }),
      authSessionRead: async () => ({ session: null, updatedAt: null }),
    };
  });
  const page = await context.newPage();
  const diagnostics = { pageErrors: [], consoleErrors: [], requestFailures: [], greenhouseRequests: [] };
  page.on('pageerror', (error) => diagnostics.pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.consoleErrors.push(message.text());
  });
  page.on('requestfailed', (request) => {
    diagnostics.requestFailures.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`);
  });
  page.on('request', (request) => {
    const url = request.url();
    // 只统计真实图片资源；Vite 开发态的 ?import 模块请求不是设置弹窗加载的温室素材。
    if (request.resourceType() === 'image'
      && !url.includes('?import')
      && /figma-greenhouse[\\/]/i.test(url)) {
      diagnostics.greenhouseRequests.push(url);
    }
  });
  await page.clock.install({ time: new Date('2026-11-26T09:00:00+08:00') });
  await page.goto(`${baseUrl}/?lmVisualPage=daily-summary`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  return { context, page, diagnostics };
};

const inspectModal = (page) => page.evaluate(() => {
  const describe = (selector) => {
    const element = document.querySelector(selector);
    if (!element) return null;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      backgroundColor: style.backgroundColor,
      color: style.color,
      borderRadius: style.borderRadius,
      borderColor: style.borderColor,
      boxShadow: style.boxShadow,
      backdropFilter: style.backdropFilter,
      webkitBackdropFilter: style.webkitBackdropFilter,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  };
  const root = document.documentElement;
  const scroll = document.querySelector('[data-testid="user-options-continuous-scroll"]');
  const footer = document.querySelector('.greenhouse-modal__footer');
  const visibleDecorations = [...document.querySelectorAll(
    '.greenhouse-modal__texture, .greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, '
    + '.greenhouse-modal__condensation-layer, .greenhouse-modal__vine, .greenhouse-modal__ripple',
  )].filter((element) => {
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  }).map((element) => element.className);
  const tokens = (() => {
    const style = getComputedStyle(root);
    return {
      background: style.getPropertyValue('--lm-paper-bg').trim(),
      surface: style.getPropertyValue('--lm-paper-surface').trim(),
      text: style.getPropertyValue('--lm-paper-text').trim(),
      line: style.getPropertyValue('--lm-paper-line').trim(),
      accent: style.getPropertyValue('--lm-paper-accent').trim(),
    };
  })();
  return {
    theme: root.getAttribute('data-theme'),
    tokens,
    shell: describe('[data-testid="user-options-greenhouse-shell"]'),
    body: describe('.greenhouse-modal__body.settings-paper'),
    card: describe('.user-options-greenhouse__section-card'),
    dangerButton: describe('.user-options-greenhouse__setting-card--danger .ant-btn'),
    navItem: describe('.user-options-greenhouse__section-nav-item.is-active'),
    primaryButton: describe('.greenhouse-modal__footer .ant-btn-primary'),
    footer: describe('.greenhouse-modal__footer'),
    documentOverflow: root.scrollWidth > root.clientWidth + 1,
    scrollOverflow: scroll ? scroll.scrollWidth > scroll.clientWidth + 1 : null,
    scrollHeight: scroll?.scrollHeight ?? 0,
    clientHeight: scroll?.clientHeight ?? 0,
    scrollTop: scroll?.scrollTop ?? 0,
    footerBottom: footer ? Math.round(footer.getBoundingClientRect().bottom) : null,
    visibleDecorations,
  };
});

const assertPaperModal = (inspection, scope) => {
  recordCheck(`${scope}: 弹体暖白底`, inspection.body?.backgroundColor === 'rgb(251, 249, 246)', inspection.body);
  recordCheck(`${scope}: 弹壳白色纸面`, inspection.shell?.backgroundColor === 'rgb(255, 255, 255)', inspection.shell);
  recordCheck(`${scope}: 弹壳 16px 圆角`, inspection.shell?.borderRadius === '16px', inspection.shell?.borderRadius);
  recordCheck(`${scope}: 卡片白底 12px 圆角`, inspection.card?.backgroundColor === 'rgb(255, 255, 255)'
    && inspection.card?.borderRadius === '12px', inspection.card);
  recordCheck(`${scope}: 近黑文字`, inspection.card?.color === 'rgb(27, 28, 26)', inspection.card?.color);
  recordCheck(`${scope}: 无玻璃模糊`, inspection.body?.backdropFilter === 'none'
    && inspection.card?.backdropFilter === 'none'
    && (!inspection.card?.webkitBackdropFilter || inspection.card.webkitBackdropFilter === 'none'), {
    body: inspection.body?.backdropFilter,
    card: inspection.card?.backdropFilter,
  });
  recordCheck(`${scope}: 静止卡片无阴影`, inspection.card?.boxShadow === 'none', inspection.card?.boxShadow);
  if (inspection.dangerButton) {
    recordCheck(`${scope}: 危险按钮纸面圆角`, inspection.dangerButton.borderRadius === '6px', inspection.dangerButton);
  }
  recordCheck(`${scope}: 无可见温室装饰`, inspection.visibleDecorations.length === 0, inspection.visibleDecorations);
  recordCheck(`${scope}: 纸面字体`, [inspection.body?.fontFamily, inspection.card?.fontFamily]
    .filter(Boolean)
    .every((font) => font.includes('Segoe UI') && font.includes('PingFang SC')
      && !font.includes('Nunito')), {
    body: inspection.body?.fontFamily,
    card: inspection.card?.fontFamily,
  });
  recordCheck(`${scope}: 无横向裁切`, !inspection.documentOverflow && inspection.scrollOverflow === false, {
    documentOverflow: inspection.documentOverflow,
    scrollOverflow: inspection.scrollOverflow,
  });
  recordCheck(`${scope}: 固定底部`, Boolean(inspection.footer) && inspection.footer.y > inspection.body.y, {
    body: inspection.body,
    footer: inspection.footer,
  });
  recordCheck(`${scope}: 中性 token`, inspection.tokens.background === '#FBF9F6'
    && inspection.tokens.surface === '#FFFFFF'
    && inspection.tokens.text === '#1B1C1A'
    && inspection.tokens.line === 'rgba(27, 28, 26, 0.10)', inspection.tokens);
};

const capture = async (page, filename, title, scope, inspect = true) => {
  await settlePage(page);
  const screenshotPath = path.join(outputDir, filename);
  await page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
  const inspection = inspect ? await inspectModal(page) : null;
  captures.push({ title, filename, scope, inspection });
  if (inspect) assertPaperModal(inspection, scope);
  console.log(`[settings-qa] captured: ${filename}`);
};

const openSettings = async (page) => {
  await page.getByRole('button', { name: '打开设置' }).click();
  await waitForStableBox(page, '[data-testid="user-options-greenhouse-shell"]');
  await page.getByRole('tab', { name: /基础设置/ }).waitFor({ state: 'visible', timeout: 30_000 });
};

const recordDiagnostics = (fixture, scope) => {
  const { diagnostics } = fixture;
  recordCheck(`${scope}: 无运行时报错`, diagnostics.pageErrors.length === 0
    && diagnostics.consoleErrors.length === 0
    && diagnostics.requestFailures.length === 0, diagnostics);
  recordCheck(`${scope}: 无温室素材请求`, diagnostics.greenhouseRequests.length === 0, diagnostics.greenhouseRequests);
};

try {
  await mkdir(outputDir, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome', headless: true });

  for (const viewport of viewports) {
    const size = `${viewport.width}x${viewport.height}`;
    const fixture = await createFixturePage(viewport);
    try {
      await openSettings(fixture.page);

      for (const tabCase of tabCases) {
        await fixture.page.locator(`#user-options-tab-${tabCase.key}`).click();
        await fixture.page.waitForTimeout(220);
        await capture(
          fixture.page,
          `settings-${tabCase.key}-${size}.png`,
          `设置弹窗 ${tabCase.label}`,
          `${tabCase.label} ${size}`,
        );
      }

      if (viewport.width === 1220) {
        const scrollBefore = await inspectModal(fixture.page);
        recordCheck('内容滚动: 初始存在真实可滚动高度', scrollBefore.scrollHeight > scrollBefore.clientHeight, {
          scrollHeight: scrollBefore.scrollHeight,
          clientHeight: scrollBefore.clientHeight,
        });
        const scrollTop = await fixture.page.locator('[data-testid="user-options-continuous-scroll"]').evaluate((element) => {
          element.scrollTop = 260;
          return element.scrollTop;
        });
        await fixture.page.waitForTimeout(220);
        const scrollAfter = await inspectModal(fixture.page);
        recordCheck('内容滚动: 滚动位移生效且底部固定', scrollTop > 0
          && scrollAfter.scrollTop > 0
          && Math.abs(scrollAfter.footerBottom - scrollBefore.footerBottom) <= 2, {
          scrollTop,
          before: scrollBefore.footerBottom,
          after: scrollAfter.footerBottom,
        });
        await capture(fixture.page, 'settings-scroll-1220x800.png', '设置弹窗内容滚动', '内容滚动 1220x800');

        await fixture.page.locator('#user-options-tab-data').click();
        await fixture.page.getByRole('button', { name: '清除所有数据' }).click();
        const confirm = fixture.page.locator('.settings-paper-confirm-root .ant-modal');
        await waitForStableBox(fixture.page, '.settings-paper-confirm-root .ant-modal');
        const okButton = confirm.getByRole('button', { name: '清除数据' });
        recordCheck('清空数据确认: 初始禁用', await okButton.isDisabled(), await okButton.isDisabled());
        const confirmSurface = await confirm.locator('.ant-modal-container').evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            backgroundColor: style.backgroundColor,
            borderRadius: style.borderRadius,
            backdropFilter: style.backdropFilter,
          };
        });
        recordCheck('清空数据确认: 纸面皮肤', confirmSurface.backgroundColor === 'rgb(255, 255, 255)'
          && confirmSurface.borderRadius === '16px'
          && confirmSurface.backdropFilter === 'none', confirmSurface);
        const confirmButtons = await confirm.locator('.ant-modal-confirm-btns .ant-btn').evaluateAll((elements) => elements.map((element) => {
          const style = getComputedStyle(element);
          return { backgroundColor: style.backgroundColor, borderRadius: style.borderRadius };
        }));
        recordCheck('清空数据确认: 按钮为纸面圆角而非暖黄胶囊', confirmButtons.length === 2
          && confirmButtons.every((button) => button.borderRadius === '6px'
            && !/rgba\(255,\s*2[0-9][0-9]/.test(button.backgroundColor)), confirmButtons);
        await capture(fixture.page, 'settings-clear-data-confirm-1220x800.png', '清空数据确认气泡', '清空数据确认');
        await confirm.getByPlaceholder('删除').fill('删除');
        recordCheck('清空数据确认: 输入“删除”后启用', !(await okButton.isDisabled()), !(await okButton.isDisabled()));
        await confirm.getByRole('button', { name: /取\s*消/ }).click();
        await confirm.waitFor({ state: 'detached', timeout: 10_000 });

        await fixture.page.locator('#user-options-tab-display').click();
        const select = fixture.page.locator('.ant-select').filter({ has: fixture.page.locator('#theme') });
        await select.click();
        await waitForStableBox(fixture.page, '.settings-paper-floating.ant-select-dropdown');
        const dropdownSurface = await fixture.page.locator('.settings-paper-floating.ant-select-dropdown').first().evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            backgroundColor: style.backgroundColor,
            borderRadius: style.borderRadius,
            backdropFilter: style.backdropFilter,
          };
        });
        recordCheck('主题下拉: 纸面皮肤', dropdownSurface.backgroundColor === 'rgb(255, 255, 255)'
          && dropdownSurface.borderRadius === '12px'
          && dropdownSurface.backdropFilter === 'none', dropdownSurface);
        await capture(fixture.page, 'settings-theme-dropdown-1220x800.png', '主题纸面下拉', '主题下拉');
        await fixture.page.keyboard.press('Escape');
        await fixture.page.locator('.settings-paper-floating.ant-select-dropdown').waitFor({ state: 'hidden', timeout: 10_000 });
        await fixture.page.getByRole('button', { name: '关闭弹窗' }).click();
        await fixture.page.getByTestId('user-options-greenhouse-shell').waitFor({ state: 'hidden', timeout: 10_000 });

        for (const theme of themes) {
          await openSettings(fixture.page);
          await fixture.page.locator('#user-options-tab-display').click();
          const themeSelect = fixture.page.locator('.ant-select').filter({ has: fixture.page.locator('#theme') });
          await themeSelect.click();
          await fixture.page.locator('.ant-select-item-option').filter({ hasText: theme.label }).click();
          await fixture.page.getByRole('button', { name: '保存设置' }).click();
          await fixture.page.waitForFunction(
            (key) => document.documentElement.getAttribute('data-theme') === key,
            theme.key,
            { timeout: 20_000 },
          );
          await fixture.page.getByTestId('user-options-greenhouse-shell').waitFor({ state: 'hidden', timeout: 10_000 });
          const persisted = await fixture.page.evaluate(
            () => JSON.parse(localStorage.getItem('lmSettingsPaperVisualSettings') ?? '{}')?.general?.theme,
          );
          recordCheck(`主题 ${theme.key}: 真实保存`, persisted === theme.key, persisted);

          await openSettings(fixture.page);
          await fixture.page.locator('#user-options-tab-display').click();
          const inspection = await inspectModal(fixture.page);
          recordCheck(`主题 ${theme.key}: accent 跟随`, inspection.primaryButton?.backgroundColor === theme.accent, {
            expected: theme.accent,
            actual: inspection.primaryButton?.backgroundColor,
          });
          recordCheck(`主题 ${theme.key}: 中性色不变`, inspection.tokens.background === '#FBF9F6'
            && inspection.tokens.surface === '#FFFFFF'
            && inspection.tokens.text === '#1B1C1A', inspection.tokens);
          await capture(fixture.page, `settings-theme-${theme.key}-1220x800.png`, `设置主题 ${theme.label}`, `主题 ${theme.key}`);
          await fixture.page.getByTestId('user-options-greenhouse-shell').getByRole('button', { name: '关闭弹窗' }).click();
          await fixture.page.getByTestId('user-options-greenhouse-shell').waitFor({ state: 'hidden', timeout: 10_000 });
        }
      }

      recordDiagnostics(fixture, `设置弹窗 ${size}`);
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
    viewports,
    expectedScreenshotCount,
    capturedScreenshotCount: captures.filter((entry) => entry.filename).length,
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
  if (metadata.capturedScreenshotCount !== expectedScreenshotCount
    || metadata.failedCheckCount > 0
    || anomalies.length > 0) {
    process.exitCode = 1;
  }
}
