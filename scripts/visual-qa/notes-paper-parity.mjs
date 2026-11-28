import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/notes-paper');
const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
];
const pages = [
  { key: 'notes', label: '笔记' },
  { key: 'journals', label: '日记库' },
];
const themes = [
  { key: 'emerald', label: '翠叶', accent: '#2A8851' },
  { key: 'sunrise', label: '朝阳', accent: '#D98B16' },
  { key: 'sunset', label: '暮光', accent: '#7950C9' },
  { key: 'mist', label: '晨雾', accent: '#5E6C7D' },
  { key: 'sky', label: '晴空', accent: '#1688BE' },
];
const expectedScreenshotCount = 15;
const checks = [];
const captures = [];
const anomalies = [];
const forbiddenRequests = [];
const paperFont = /Segoe UI|PingFang SC|Microsoft YaHei/;
let browser;

const recordCheck = (name, passed, evidence) => {
  checks.push({ name, passed: Boolean(passed), evidence });
  if (!passed) anomalies.push({ type: 'contract', name, evidence });
};

const normalizeColor = (value) => {
  if (typeof value !== 'string') return value;
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (!hex) return value.trim();
  const number = Number.parseInt(hex[1], 16);
  return `rgb(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255})`;
};

const waitForStableBox = async (page, selector) => {
  const locator = page.locator(selector).first();
  await locator.waitFor({ state: 'visible', timeout: 30_000 });
  let previous = '';
  let stableCount = 0;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const signature = await locator.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return [rect.x, rect.y, rect.width, rect.height, style.opacity].join('|');
    });
    stableCount = signature === previous ? stableCount + 1 : 0;
    if (stableCount >= 2) return;
    previous = signature;
    await page.waitForTimeout(100);
  }
  throw new Error(`Element did not stabilize: ${selector}`);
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
  await page.waitForTimeout(260);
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
        deviceId: 'notes-paper-qa-fixture',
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
  page.on('request', (request) => {
    // 共享 manifest 仍以 ?import&url 形式返回 URL 字符串，不是页面实际加载的图片。
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    if (request.resourceType() === 'image' && /figma-greenhouse[\\/]notes/i.test(request.url())) {
      forbiddenRequests.push(request.url());
    }
  });
  await page.clock.install({ time: new Date('2026-05-10T10:00:00+08:00') });
  await page.goto(`${baseUrl}/?lmVisualPage=${pageKey}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await waitForStableBox(page, '[data-testid="notes-figma-scene"]');
  return { context, page, diagnostics };
};

const inspectPage = (page) => page.evaluate(() => {
  const box = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      right: rect.right, bottom: rect.bottom,
    };
  };
  const styleOf = (element) => {
    if (!element) return null;
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      color: style.color,
      borderRadius: style.borderRadius,
      boxShadow: style.boxShadow,
      backdropFilter: style.backdropFilter || style.webkitBackdropFilter,
      fontFamily: style.fontFamily,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      animationName: style.animationName,
      animationDuration: style.animationDuration,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    };
  };
  const root = document.querySelector('[data-testid="notes-figma-scene"]');
  const pageViewport = document.querySelector('[data-testid="lm-page-viewport"]');
  const stage = document.querySelector('.notes-paper-stage');
  const topbar = document.querySelector('.notes-topbar');
  const sidebar = document.querySelector('.notes-sidebar');
  const editor = document.querySelector('.notes-editor');
  const tree = document.querySelector('.notes-tree');
  const body = document.querySelector('.notes-mdxeditor [class*="rootContentEditableWrapper"]');
  const decoration = document.querySelectorAll(
    '[data-testid^="notes-figma-"][data-testid$="-plant"], [data-testid="notes-figma-sidebar-bottom-decor"], [data-testid="notes-figma-editor-bottom-strip"], [data-testid="notes-figma-editor-right-vine"], [data-testid="notes-figma-editor-terrarium"]',
  );
  const allImages = [...document.querySelectorAll('img')].map((image) => image.getAttribute('src') || '');
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    viewportBox: box(pageViewport),
    documentScrollWidth: document.documentElement.scrollWidth,
    scene: {
      paperScene: root?.getAttribute('data-paper-scene') ?? null,
      backgroundSource: root?.getAttribute('data-background-source') ?? null,
      backgroundAsset: root?.getAttribute('data-background-asset') ?? null,
      box: box(root),
      style: styleOf(root),
    },
    stage: { box: box(stage), style: styleOf(stage) },
    topbar: { box: box(topbar), style: styleOf(topbar) },
    sidebar: { box: box(sidebar), style: styleOf(sidebar) },
    editor: { box: box(editor), style: styleOf(editor) },
    tree: { style: styleOf(tree) },
    editorBody: { style: styleOf(body), present: Boolean(body) },
    decorationCount: decoration.length,
    greenhouseImages: allImages.filter((src) => /figma-greenhouse|\.figma\//i.test(src)),
    visibleText: {
      hasNotes: document.body.textContent?.includes('笔记工作区') ?? false,
      hasJournals: document.body.textContent?.includes('日记库') ?? false,
      hasSearch: Boolean(document.querySelector('input[aria-label="搜索笔记"]')),
    },
    tokens: {
      accent: getComputedStyle(document.documentElement).getPropertyValue('--lm-paper-accent').trim(),
      background: getComputedStyle(document.documentElement).getPropertyValue('--lm-paper-bg').trim(),
      surface: getComputedStyle(document.documentElement).getPropertyValue('--lm-paper-surface').trim(),
      text: getComputedStyle(document.documentElement).getPropertyValue('--lm-paper-text').trim(),
      theme: document.documentElement.getAttribute('data-theme'),
    },
  };
});

const assertPaperContract = (inspection, scope) => {
  const { scene, stage, topbar, sidebar, editor, tree, editorBody } = inspection;
  recordCheck(`${scope}: 纸面场景属性`, scene.paperScene === 'notes' || scene.paperScene === 'journals', scene.paperScene);
  recordCheck(`${scope}: 无共享温室背景标记`, !scene.backgroundSource && !scene.backgroundAsset, {
    source: scene.backgroundSource, asset: scene.backgroundAsset,
  });
  recordCheck(`${scope}: 暖白满铺`, normalizeColor(scene.style.background) === 'rgb(251, 249, 246)', scene.style.background);
  recordCheck(`${scope}: 页面不滚`, scene.style.overflowY === 'hidden' && scene.style.scrollHeight <= scene.style.clientHeight + 1, {
    overflowY: scene.style.overflowY, scrollHeight: scene.style.scrollHeight, clientHeight: scene.style.clientHeight,
  });
  const contentWidth = inspection.viewportBox?.width ?? inspection.viewport.width;
  const expectedStageWidth = Math.min(1500, contentWidth - 32);
  recordCheck(`${scope}: 1500/16px 工作台轨道`, Math.abs(stage.box.width - expectedStageWidth) <= 2, {
    stageWidth: stage.box.width, contentWidth, expectedStageWidth,
  });
  for (const [name, surface] of [['顶栏', topbar], ['侧栏', sidebar], ['编辑器', editor]]) {
    recordCheck(`${scope}: ${name}白卡纸面`, normalizeColor(surface.style.background) === 'rgb(255, 255, 255)'
      && surface.style.borderRadius === '12px'
      && (surface.style.boxShadow === 'none' || surface.style.boxShadow === '')
      && (!surface.style.backdropFilter || surface.style.backdropFilter === 'none'), surface.style);
  }
  recordCheck(`${scope}: 近黑主文字`, normalizeColor(scene.style.color) === 'rgb(27, 28, 26)', scene.style.color);
  recordCheck(`${scope}: 纸面字体`, paperFont.test(scene.style.fontFamily), scene.style.fontFamily);
  recordCheck(`${scope}: 短淡入动画`, scene.style.animationName === 'notes-paper-enter'
    && scene.style.animationDuration === '0.18s', {
    name: scene.style.animationName, duration: scene.style.animationDuration,
  });
  recordCheck(`${scope}: 内部滚动`, ['auto', 'scroll'].includes(tree.style.overflowY)
    && (!editorBody.present || ['auto', 'scroll'].includes(editorBody.style.overflowY)), {
    tree: tree.style.overflowY,
    editorBodyPresent: editorBody.present,
    editorBody: editorBody.style?.overflowY ?? null,
  });
  recordCheck(`${scope}: 无横向裁切`, inspection.documentScrollWidth <= inspection.viewport.width
    && scene.style.scrollWidth <= scene.style.clientWidth + 1, {
    documentScrollWidth: inspection.documentScrollWidth,
    viewportWidth: inspection.viewport.width,
    sceneScrollWidth: scene.style.scrollWidth,
    sceneClientWidth: scene.style.clientWidth,
  });
  recordCheck(`${scope}: 无温室装饰节点`, inspection.decorationCount === 0, inspection.decorationCount);
  recordCheck(`${scope}: 无温室素材图片`, inspection.greenhouseImages.length === 0, inspection.greenhouseImages);
};

const capture = async (page, filename, title, scope) => {
  await settlePage(page);
  const inspection = await inspectPage(page);
  await page.screenshot({ path: path.join(outputDir, filename), fullPage: false, animations: 'disabled' });
  captures.push({ title, filename, scope, inspection });
  console.log(`[notes-qa] captured: ${filename}`);
  return inspection;
};

const recordDiagnostics = (fixture, filename) => {
  const { pageErrors, consoleErrors, requestFailures } = fixture.diagnostics;
  if (pageErrors.length || consoleErrors.length || requestFailures.length) {
    anomalies.push({ type: 'browser-diagnostics', filename, diagnostics: fixture.diagnostics });
  }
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

  for (const pageInfo of pages) {
    for (const viewport of viewports) {
      const fixture = await createFixturePage(pageInfo.key, viewport);
      const filename = `notes-paper-${pageInfo.key}-${viewport.width}x${viewport.height}.png`;
      const inspection = await capture(fixture.page, filename, `${pageInfo.label}纸面 ${viewport.width}x${viewport.height}`, `${pageInfo.label} ${viewport.width}x${viewport.height}`);
      assertPaperContract(inspection, `${pageInfo.label} ${viewport.width}x${viewport.height}`);
      recordCheck(`${pageInfo.label} ${viewport.width}: 中文界面可用`,
        pageInfo.key === 'notes' ? inspection.visibleText.hasNotes : inspection.visibleText.hasJournals,
        inspection.visibleText);
      recordCheck(`${pageInfo.label} ${viewport.width}: 搜索入口存在`, inspection.visibleText.hasSearch, inspection.visibleText.hasSearch);
      recordCheck(`${pageInfo.label} ${viewport.width}: 无温室运行时请求`, forbiddenRequests.length === 0, forbiddenRequests);
      recordDiagnostics(fixture, filename);
      await fixture.context.close();
    }
  }

  const notesFixture = await createFixturePage('notes', viewports[0]);
  const notesPage = notesFixture.page;

  const treeNode = notesPage.locator('.notes-tree .ant-tree-treenode:not([aria-hidden="true"])').first();
  const treeNodeBox = await treeNode.boundingBox();
  if (!treeNodeBox) throw new Error('Right-click target tree node is not visible');
  await notesPage.mouse.click(
    treeNodeBox.x + treeNodeBox.width / 2,
    treeNodeBox.y + treeNodeBox.height / 2,
    { button: 'right' },
  );
  await notesPage.locator('.ant-dropdown:visible').first().waitFor({ state: 'visible', timeout: 10_000 });
  const menuInspection = await capture(
    notesPage, 'notes-paper-context-menu.png', '笔记树右键菜单纸面', '右键菜单',
  );
  const menuStyle = await notesPage.locator('.ant-dropdown').first().evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, backdropFilter: style.backdropFilter || style.webkitBackdropFilter, radius: style.borderRadius };
  });
  recordCheck('右键菜单: 纸面浮层', normalizeColor(menuStyle.background) === 'rgb(255, 255, 255)'
    && (!menuStyle.backdropFilter || menuStyle.backdropFilter === 'none'), menuStyle);
  await notesPage.keyboard.press('Escape');
  recordCheck('右键菜单: 页面仍无横向裁切', menuInspection.documentScrollWidth <= menuInspection.viewport.width,
    menuInspection.documentScrollWidth);
  recordDiagnostics(notesFixture, 'notes-paper-context-menu.png');

  await notesPage.getByRole('button', { name: '更多', exact: true }).click();
  const exportMenuItem = notesPage.locator('.ant-dropdown:visible').getByText('导出为 PDF').first();
  await exportMenuItem.waitFor({ state: 'visible', timeout: 10_000 });
  const exportMenuVisible = await exportMenuItem.isVisible();
  await capture(notesPage, 'notes-paper-export-menu.png', '笔记导出入口纸面', '导入导出');
  recordCheck('导入导出: 导出 PDF 入口存在', exportMenuVisible, exportMenuVisible);
  const importVisible = await notesPage.getByRole('button', { name: '导入 Markdown' }).isVisible();
  recordCheck('导入导出: 导入 Markdown 入口存在', importVisible, importVisible);
  await notesPage.keyboard.press('Escape');
  recordDiagnostics(notesFixture, 'notes-paper-export-menu.png');

  await notesPage.getByRole('textbox', { name: '搜索笔记' }).fill('z');
  await notesPage.getByText('至少输入 2 个字符').waitFor({ state: 'visible', timeout: 10_000 });
  await capture(notesPage, 'notes-paper-search-empty.png', '笔记搜索空态纸面', '空态');
  recordCheck('空态: 搜索引导提示为纸面', await notesPage.getByText('至少输入 2 个字符').isVisible(), true);
  recordDiagnostics(notesFixture, 'notes-paper-search-empty.png');
  await notesFixture.context.close();

  const journalsFixture = await createFixturePage('journals', viewports[0]);
  await capture(journalsFixture.page, 'notes-paper-journal-empty.png', '日记库空态纸面', '日记库空态');
  recordCheck('空态: 日记库无选中日记提示', await journalsFixture.page.getByText('选择一篇日记开始查看').isVisible(), true);
  recordDiagnostics(journalsFixture, 'notes-paper-journal-empty.png');
  await journalsFixture.context.close();

  const themeFixture = await createFixturePage('notes', viewports[0]);
  for (const theme of themes) {
    await switchTheme(themeFixture.page, theme);
    const inspection = await capture(
      themeFixture.page, `notes-paper-theme-${theme.key}.png`, `笔记主题 ${theme.label}`, `主题 ${theme.key}`,
    );
    const persisted = await themeFixture.page.evaluate(() => (
      JSON.parse(localStorage.getItem('lmPaperVisualSettings') ?? '{}')?.general?.theme
    ));
    recordCheck(`主题 ${theme.key}: 真实保存`, persisted === theme.key, persisted);
    recordCheck(`主题 ${theme.key}: accent 跟随`, normalizeColor(inspection.tokens.accent) === normalizeColor(theme.accent), {
      actual: inspection.tokens.accent, expected: theme.accent,
    });
    recordCheck(`主题 ${theme.key}: 中性色不变`, normalizeColor(inspection.tokens.background) === 'rgb(251, 249, 246)'
      && normalizeColor(inspection.tokens.surface) === 'rgb(255, 255, 255)'
      && normalizeColor(inspection.tokens.text) === 'rgb(27, 28, 26)', inspection.tokens);
    recordDiagnostics(themeFixture, `notes-paper-theme-${theme.key}.png`);
  }
  await themeFixture.context.close();
} catch (error) {
  anomalies.push({ type: 'runner', message: error instanceof Error ? error.message : String(error) });
  console.error('[notes-qa] failed:', error);
} finally {
  if (browser) await browser.close();
}

const failedCheckCount = checks.filter((check) => !check.passed).length;
const metadata = {
  generatedAt: new Date().toISOString(),
  baseUrl,
  viewports,
  pages: pages.map((item) => item.key),
  expectedScreenshotCount,
  capturedScreenshotCount: captures.length,
  checkCount: checks.length,
  failedCheckCount,
  anomalyCount: anomalies.length,
  forbiddenRequestCount: forbiddenRequests.length,
  captures,
  checks,
  anomalies,
  forbiddenRequests,
};
await writeFile(path.join(outputDir, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
console.log(`[notes-qa] metadata: ${path.join(outputDir, 'metadata.json')}`);
console.log(`[notes-qa] screenshots ${captures.length}/${expectedScreenshotCount}, checks ${checks.length - failedCheckCount}/${checks.length}, failed ${failedCheckCount}, anomalies ${anomalies.length}`);
if (captures.length !== expectedScreenshotCount || failedCheckCount > 0 || anomalies.length > 0) {
  process.exitCode = 1;
}
