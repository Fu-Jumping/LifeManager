import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/health-paper');
const viewports = [
  { width: 1220, height: 800, key: '1220x800' },
  { width: 1180, height: 860, key: '1180x860' },
  { width: 1920, height: 1080, key: '1920x1080' },
];
const themes = [
  { key: 'emerald', accent: '#2A8851' },
  { key: 'sunrise', accent: '#D98B16' },
  { key: 'sunset', accent: '#7950C9' },
  { key: 'mist', accent: '#5E6C7D' },
  { key: 'sky', accent: '#1688BE' },
];
const expectedScreenshotCount = 18;
const paperBg = 'rgb(251, 249, 246)';
const paperFontPattern = /Segoe UI|PingFang SC|Microsoft YaHei/;
const forbiddenFontPattern = /Nunito/;
const checks = [];
const captures = [];
const anomalies = [];
const consoleErrors = [];
const pageErrors = [];
const failedResponses = [];
const healthAssetRequests = [];
let browser;

const recordCheck = (name, passed, evidence = {}) => {
  checks.push({ name, passed: Boolean(passed), evidence });
  if (!passed) anomalies.push({ type: 'contract', name, evidence });
};

const capture = async (page, name) => {
  const filePath = path.join(outputDir, `${name}.png`);
  await page.screenshot({ path: filePath, fullPage: false });
  captures.push({ name, file: path.relative(process.cwd(), filePath).replaceAll('\\', '/') });
};

const collectPageMetrics = async (page, section) => page.evaluate((activeSection) => {
  const element = (selector) => document.querySelector(selector);
  const rect = (selector) => {
    const node = element(selector);
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return {
      left: Math.round(box.left),
      top: Math.round(box.top),
      right: Math.round(box.right),
      bottom: Math.round(box.bottom),
      width: Math.round(box.width),
      height: Math.round(box.height),
    };
  };
  const style = (selector) => {
    const node = element(selector);
    if (!node) return null;
    const computed = getComputedStyle(node);
    return {
      backgroundColor: computed.backgroundColor,
      borderRadius: computed.borderRadius,
      boxShadow: computed.boxShadow,
      backdropFilter: computed.backdropFilter,
      overflowX: computed.overflowX,
      overflowY: computed.overflowY,
      fontFamily: computed.fontFamily,
      color: computed.color,
    };
  };
  const scrollOf = (selector) => {
    const node = element(selector);
    if (!node) return null;
    const computed = getComputedStyle(node);
    return {
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      overflowY: computed.overflowY,
    };
  };
  const panelSelectors = activeSection === 'sleep'
    ? [
        '[data-testid="health-sleep-history-panel"]',
        '[data-testid="health-sleep-main-panel"]',
        '[data-testid="health-sleep-import-panel"]',
        '[data-testid="health-sleep-trend-panel"]',
      ]
    : [
        '[data-testid="health-diet-timeline-column"]',
        '[data-testid="health-diet-entry-column"]',
        '.water-tracker-card',
        '.diet-favorites-panel-card',
      ];
  const scrollSelectors = activeSection === 'sleep'
    ? ['.health-sleep-history-list', '.health-sleep-import-scroll']
    : ['.health-diet-timeline-scroll', '.health-diet-entry-scroll', '.water-tracker-card__intake-scroll', '.diet-favorites-panel-list'];
  const root = element('[data-testid="health-record-figma-scene"]');
  const content = element('[data-testid="lm-app-content"]');
  const viewport = element('[data-testid="lm-page-viewport"]');
  const hero = element('.health-record-figma-scene__hero');
  const stage = element('.health-record-figma-scene__stage');
  const frame = element('.health-record-figma-scene__frame');
  return {
    activeSection,
    toward: {
      content: rect('[data-testid="lm-app-content"]'),
      viewport: rect('[data-testid="lm-page-viewport"]'),
      frame: rect('.health-record-figma-scene__frame'),
      hero: rect('.health-record-figma-scene__hero'),
      stage: rect('.health-record-figma-scene__stage'),
    },
    colors: {
      root: style('[data-testid="health-record-figma-scene"]'),
      hero: style('.health-record-figma-scene__hero'),
      frame: style('.health-record-figma-scene__frame'),
      panels: panelSelectors.map((selector) => ({ selector, style: style(selector) })),
    },
    panels: panelSelectors.map((selector) => ({ selector, rect: rect(selector), style: style(selector) })),
    scroll: {
      root: scrollOf('[data-testid="health-record-figma-scene"]'),
      stage: scrollOf('.health-record-figma-scene__stage'),
      frame: scrollOf('.health-record-figma-scene__frame'),
      viewport: scrollOf('[data-testid="lm-page-viewport"]'),
      whitelist: scrollSelectors.map((selector) => ({ selector, scroll: scrollOf(selector) })),
    },
    layout: {
      rootScrollWidth: root?.scrollWidth ?? null,
      rootClientWidth: root?.clientWidth ?? null,
      stageScrollWidth: stage?.scrollWidth ?? null,
      stageClientWidth: stage?.clientWidth ?? null,
      viewportScrollWidth: viewport?.scrollWidth ?? null,
      viewportClientWidth: viewport?.clientWidth ?? null,
      contentScrollWidth: content?.scrollWidth ?? null,
      contentClientWidth: content?.clientWidth ?? null,
      frameWidth: frame?.getBoundingClientRect().width ?? null,
      frameLeft: frame?.getBoundingClientRect().left ?? null,
      frameRight: frame?.getBoundingClientRect().right ?? null,
      contentLeft: content?.getBoundingClientRect().left ?? null,
      contentRight: content?.getBoundingClientRect().right ?? null,
      heroHeight: hero?.getBoundingClientRect().height ?? null,
    },
    dom: {
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
      sharedBackgroundCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
      sceneImages: Array.from(root?.querySelectorAll('img') ?? []).map((image) => image.getAttribute('src') ?? ''),
      generatedAssetNodes: root?.querySelectorAll('[data-generated-ui-asset-name]').length ?? 0,
      greenhouseTextureNodes: root?.querySelectorAll([
        '.health-record-glass-panel',
        '.health-sleep-history-panel__decor',
        '.health-diet-timeline-column__decor',
        '.health-sleep-import-panel__garden-decor',
        '.health-sleep-import-panel__lower-decor',
        '.health-sleep-trend-panel__left-decor',
        '.health-sleep-trend-panel__fence-decor',
        '.health-sleep-trend-panel__right-decor',
        '[data-health-surface-asset]',
        '[data-generated-ui-assets]',
      ].join(',')).length ?? 0,
      hasScene: Boolean(root),
      bodyText: document.body.innerText,
      bodyFont: getComputedStyle(document.body).fontFamily,
      sceneBackdrop: root ? getComputedStyle(root).backdropFilter : null,
      heroBackdrop: hero ? getComputedStyle(hero).backdropFilter : null,
    },
  };
}, section);

const validatePageMetrics = (label, metrics) => {
  const { layout, colors, scroll, dom, panels } = metrics;
  recordCheck(`${label}: paper page background`, colors.root?.backgroundColor === paperBg, colors.root);
  recordCheck(`${label}: scenic full-bleed frame`, Boolean(metrics.toward.frame), metrics.toward.frame);
  recordCheck(
    `${label}: 1500px max track and 16px gutters`,
    layout.frameWidth !== null
      && layout.frameWidth <= 1500
      && layout.frameLeft - layout.contentLeft >= 15
      && layout.contentRight - layout.frameRight >= 15,
    layout,
  );
  recordCheck(`${label}: page does not scroll`, scroll.viewport?.overflowY === 'hidden', scroll.viewport);
  recordCheck(
    `${label}: no horizontal overflow`,
    layout.rootScrollWidth === layout.rootClientWidth
      && layout.stageScrollWidth === layout.stageClientWidth
      && layout.viewportScrollWidth === layout.viewportClientWidth
      && layout.contentScrollWidth === layout.contentClientWidth,
    layout,
  );
  recordCheck(`${label}: no shared greenhouse background`, dom.sharedBackgroundCount === 0, dom.sharedBackgroundCount);
  recordCheck(`${label}: no greenhouse image requests in DOM`, dom.sceneImages.every((src) => !src.includes('figma-greenhouse')), dom.sceneImages);
  recordCheck(`${label}: no generated health asset nodes`, dom.generatedAssetNodes === 0, dom.generatedAssetNodes);
  recordCheck(`${label}: no greenhouse material nodes`, dom.greenhouseTextureNodes === 0, dom.greenhouseTextureNodes);
  recordCheck(`${label}: no glass or blur`, dom.sceneBackdrop === 'none' && dom.heroBackdrop === 'none', {
    scene: dom.sceneBackdrop,
    hero: dom.heroBackdrop,
  });
  recordCheck(`${label}: paper font stack`, paperFontPattern.test(dom.bodyFont) && !forbiddenFontPattern.test(dom.bodyFont), dom.bodyFont);
  recordCheck(`${label}: Chinese renders without replacement glyphs`, !dom.bodyText.includes('\uFFFD'), dom.bodyText.slice(0, 80));
  recordCheck(`${label}: panels are present`, panels.length >= 3 && panels.every((panel) => panel.rect), panels.map((panel) => panel.selector));
  recordCheck(
    `${label}: panels use white paper surface`,
    panels.every((panel) => panel.style?.backgroundColor === 'rgb(255, 255, 255)'),
    panels.map((panel) => ({ selector: panel.selector, background: panel.style?.backgroundColor })),
  );
  recordCheck(
    `${label}: panels use 12px radius without blur`,
    panels.every((panel) => panel.style?.borderRadius === '12px' && panel.style?.backdropFilter === 'none'),
    panels.map((panel) => ({ selector: panel.selector, radius: panel.style?.borderRadius, blur: panel.style?.backdropFilter })),
  );
  recordCheck(
    `${label}: only whitelisted internals scroll`,
    scroll.whitelist.every((entry) => entry.scroll && ['auto', 'scroll'].includes(entry.scroll.overflowY)),
    scroll.whitelist,
  );
};

const openDatePicker = async (page) => {
  await page.locator('.health-record-date-picker').click();
  await page.locator('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)').waitFor({ state: 'visible' });
};

const selectDate = async (page, isoDate) => {
  await openDatePicker(page);
  const targetMonth = isoDate.slice(0, 7);
  const dropdown = page.locator('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)');
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const inViewTitle = await dropdown.locator('td.ant-picker-cell-in-view').first().getAttribute('title');
    const currentMonth = (inViewTitle ?? '').slice(0, 7);
    if (currentMonth === targetMonth) break;
    const goPrevious = currentMonth > targetMonth;
    await dropdown.locator(`.ant-picker-header-${goPrevious ? 'prev' : 'next'}-btn`).click();
    await page.waitForTimeout(160);
  }
  const cell = dropdown.locator(`td[title="${isoDate}"] .ant-picker-cell-inner`);
  await cell.click();
  await page.waitForTimeout(300);
};

const evaluateModal = async (page, selector) => page.evaluate((target) => {
  const shell = document.querySelector(target);
  if (!shell) return null;
  const shellStyle = getComputedStyle(shell);
  const decoration = (name) => {
    const node = document.querySelector(name);
    if (!node) return null;
    return getComputedStyle(node).display;
  };
  const sectionCard = document.querySelector(
    `${target} .paper-modal-section-card, ${target} .paper-section-card, ${target} .sleep-record-paper-form__night-time, ${target} .sleep-record-paper-form__quality`,
  );
  const sectionStyle = sectionCard ? getComputedStyle(sectionCard) : null;
  return {
    shellBackground: shellStyle.backgroundColor,
    shellRadius: shellStyle.borderRadius,
    shellBackdrop: shellStyle.backdropFilter,
    sectionBackground: sectionStyle?.backgroundColor ?? null,
    sectionRadius: sectionStyle?.borderRadius ?? null,
    sectionBackdrop: sectionStyle?.backdropFilter ?? null,
    textureDisplay: decoration('.greenhouse-modal__texture'),
    mistDisplay: decoration('.greenhouse-modal__mist-layer'),
    vineDisplay: decoration('.greenhouse-modal__vine'),
  };
}, selector);

const csv = [
  '日期,入睡时间,起床时间,睡眠质量,入睡耗时,夜醒次数,起床精力',
  ...Array.from({ length: 12 }, (_, index) => {
    const day = String(index + 1).padStart(2, '0');
    return `2026-06-${day},23:10,07:00,4,15,1,4`;
  }),
].join('\n');

await mkdir(outputDir, { recursive: true });
browser = await chromium.launch({ channel: 'chrome' });

for (const viewport of viewports) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
  });
  await context.addInitScript(() => {
    localStorage.setItem('sidebarCollapsed', 'false');
    localStorage.setItem('health-record:last-section', 'sleep');
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push({ viewport: viewport.key, text: message.text() });
  });
  page.on('pageerror', (error) => pageErrors.push({ viewport: viewport.key, text: String(error) }));
  page.on('response', (response) => {
    if (response.status() >= 400) failedResponses.push({ viewport: viewport.key, url: response.url(), status: response.status() });
  });
  page.on('request', (request) => {
    const url = request.url();
    if (/figma-greenhouse[\\/]health/i.test(url) || /generated-ui-assets.*(prop-health|texture-health)/i.test(url)) {
      healthAssetRequests.push({ viewport: viewport.key, url, resourceType: request.resourceType() });
    }
  });

  await page.goto(`${baseUrl}/?lmVisualPage=health-sleep`, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.waitForSelector('[data-testid="health-record-figma-scene"]', { timeout: 60_000 });
  await page.waitForTimeout(500);
  const sleepMetrics = await collectPageMetrics(page, 'sleep');
  validatePageMetrics(`sleep-${viewport.key}`, sleepMetrics);
  await capture(page, `health-sleep-${viewport.key}`);

  await page.goto(`${baseUrl}/?lmVisualPage=health-diet`, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.waitForSelector('[data-testid="health-record-figma-scene"]', { timeout: 60_000 });
  await page.waitForTimeout(500);
  const dietMetrics = await collectPageMetrics(page, 'diet');
  validatePageMetrics(`diet-${viewport.key}`, dietMetrics);
  await capture(page, `health-diet-${viewport.key}`);

  if (viewport.key === '1220x800') {
    await page.goto(`${baseUrl}/?lmVisualPage=health-sleep`, { waitUntil: 'networkidle', timeout: 60_000 });
    await page.waitForSelector('[data-testid="health-record-figma-scene"]', { timeout: 60_000 });
    await page.waitForTimeout(400);

    await page.locator('input[type="file"]').setInputFiles({
      name: 'sleep-paper-qa.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    await page.waitForSelector('[data-testid="health-sleep-import-preview-scroll"]', { timeout: 20_000 });
    await page.waitForTimeout(400);
    const importMetrics = await page.evaluate(() => {
      const preview = document.querySelector('[data-testid="health-sleep-import-preview-scroll"]');
      const panel = document.querySelector('[data-testid="health-sleep-import-panel"]');
      const confirm = document.querySelector('.health-sleep-import-confirm');
      const panelRect = panel?.getBoundingClientRect();
      return {
        previewScrollHeight: preview?.scrollHeight ?? null,
        previewClientHeight: preview?.clientHeight ?? null,
        previewOverflowY: preview ? getComputedStyle(preview).overflowY : null,
        confirmDisabled: confirm?.hasAttribute('disabled') ?? true,
        panelBottom: panelRect?.bottom ?? null,
        viewportHeight: window.innerHeight,
      };
    });
    recordCheck(
      'CSV import: preview is created and scrolls internally',
      importMetrics.previewScrollHeight > importMetrics.previewClientHeight
        && importMetrics.previewOverflowY === 'auto'
        && importMetrics.confirmDisabled === false,
      importMetrics,
    );
    recordCheck('CSV import: panel stays inside the viewport', importMetrics.panelBottom <= importMetrics.viewportHeight, importMetrics);
    await capture(page, 'health-sleep-import');

    await openDatePicker(page);
    await page.waitForTimeout(400);
    const datePickerMetrics = await page.evaluate(() => {
      const dropdown = document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden) .ant-picker-panel-container');
      if (!dropdown) return null;
      const style = getComputedStyle(dropdown);
      return {
        background: style.backgroundColor,
        radius: style.borderRadius,
        backdrop: style.backdropFilter,
        font: style.fontFamily,
      };
    });
    recordCheck(
      'date picker: paper floating panel',
      datePickerMetrics?.background === 'rgb(255, 255, 255)'
        && datePickerMetrics?.radius === '12px'
        && datePickerMetrics?.backdrop === 'none',
      datePickerMetrics,
    );
    await capture(page, 'health-date-picker');
    await page.keyboard.press('Escape');

    await selectDate(page, '2026-04-01');
    const emptyState = await page.evaluate(() => ({
      hasEmpty: Boolean(document.querySelector('.health-sleep-main-card--empty')),
      text: document.querySelector('.health-sleep-main-card--empty')?.textContent ?? '',
    }));
    recordCheck('sleep empty state: paper local empty', emptyState.hasEmpty && emptyState.text.includes('当天还没有睡眠记录'), emptyState);
    await capture(page, 'health-sleep-empty');
    await page.locator('.health-sleep-history-item').filter({ hasText: '2026-05-10' }).click();
    await page.waitForTimeout(250);

    await page.getByRole('button', { name: /编辑睡眠/ }).click();
    await page.waitForSelector('[data-testid="sleep-record-paper-modal"]', { timeout: 20_000 });
    await page.waitForTimeout(500);
    const sleepModal = await evaluateModal(page, '[data-testid="sleep-record-paper-modal"]');
    // 温室拆除后贴图/雾层/藤蔓装饰节点已整体移除；「无装饰」当前合同是节点缺席（null）。
    recordCheck(
      'sleep record modal: paper shell and section cards',
      sleepModal?.shellBackground === 'rgb(255, 255, 255)'
        && sleepModal?.shellBackdrop === 'none'
        && sleepModal?.sectionBackground === 'rgb(246, 243, 238)'
        && sleepModal?.sectionRadius === '10px'
        && sleepModal?.sectionBackdrop === 'none'
        && sleepModal?.textureDisplay == null
        && sleepModal?.mistDisplay == null
        && sleepModal?.vineDisplay == null,
      sleepModal,
    );
    await capture(page, 'health-sleep-record-modal');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    await page.goto(`${baseUrl}/?lmVisualPage=health-diet`, { waitUntil: 'networkidle', timeout: 60_000 });
    await page.waitForSelector('[data-testid="health-diet-layout"]', { timeout: 60_000 });
    await page.waitForTimeout(400);

    const waterMetrics = await page.evaluate(() => {
      const intake = document.querySelector('.water-tracker-card__intake-scroll');
      const favorites = document.querySelector('.diet-favorites-panel-list');
      const card = document.querySelector('.water-tracker-card');
      return {
        intakeCount: intake?.getAttribute('data-record-count') ?? null,
        intakeOverflowY: intake ? getComputedStyle(intake).overflowY : null,
        intakeMaxHeight: intake ? getComputedStyle(intake).maxHeight : null,
        favoritesOverflowY: favorites ? getComputedStyle(favorites).overflowY : null,
        cardRadius: card ? getComputedStyle(card).borderRadius : null,
        cardBackground: card ? getComputedStyle(card).backgroundColor : null,
        cardBlur: card ? getComputedStyle(card).backdropFilter : null,
      };
    });
    recordCheck(
      'water card: paper surface with internal intake scroll',
      waterMetrics.intakeCount === '1'
        && waterMetrics.intakeOverflowY === 'auto'
        && waterMetrics.cardRadius === '12px'
        && waterMetrics.cardBackground === 'rgb(255, 255, 255)'
        && waterMetrics.cardBlur === 'none',
      waterMetrics,
    );
    recordCheck('favorites: internal list scroll', waterMetrics.favoritesOverflowY === 'auto', waterMetrics);

    await page.getByTestId('water-goal-settings').click();
    await page.waitForSelector('[data-testid="water-goal-paper-modal"]', { timeout: 20_000 });
    await page.waitForTimeout(500);
    const waterModal = await evaluateModal(page, '[data-testid="water-goal-paper-modal"]');
    // 温室拆除后贴图装饰节点已整体移除；「无装饰」当前合同是节点缺席（null）。
    recordCheck(
      'water goal modal: paper shell and section cards',
      waterModal?.shellBackground === 'rgb(255, 255, 255)'
        && waterModal?.shellBackdrop === 'none'
        && waterModal?.sectionBackground === 'rgb(246, 243, 238)'
        && waterModal?.sectionRadius === '10px'
        && waterModal?.textureDisplay == null,
      waterModal,
    );
    await capture(page, 'health-water-goal-modal');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    const deleteButton = page.locator('[data-testid^="diet-timeline-delete-"]').first();
    await deleteButton.click();
    await page.waitForSelector('.ant-modal-confirm', { timeout: 20_000 });
    await page.waitForTimeout(400);
    const confirmMetrics = await page.evaluate(() => {
      const content = document.querySelector('.ant-modal-confirm .ant-modal-container');
      if (!content) return null;
      const style = getComputedStyle(content);
      return {
        background: style.backgroundColor,
        radius: style.borderRadius,
        backdrop: style.backdropFilter,
        maskBackdrop: getComputedStyle(document.querySelector('.ant-modal-mask')).backdropFilter,
      };
    });
    recordCheck(
      'delete confirm: paper modal',
      confirmMetrics?.background === 'rgb(255, 255, 255)'
        && confirmMetrics?.radius === '16px'
        && confirmMetrics?.backdrop === 'none',
      confirmMetrics,
    );
    await capture(page, 'health-diet-delete-confirm');
    await page.locator('.ant-modal-confirm-btns .ant-btn-default').first().click();
    await page.waitForTimeout(300);

    await selectDate(page, '2026-04-01');
    const dietEmpty = await page.evaluate(() => document.querySelector('.health-diet-timeline-scroll')?.textContent ?? '');
    recordCheck('diet empty state: paper empty prompt', dietEmpty.includes('今天还没有记录哦'), dietEmpty.slice(0, 80));
    await capture(page, 'health-diet-empty');

    await page.goto(`${baseUrl}/?lmVisualPage=health-sleep`, { waitUntil: 'networkidle', timeout: 60_000 });
    await page.waitForSelector('[data-testid="health-record-figma-scene"]', { timeout: 60_000 });
    await page.waitForTimeout(400);
    for (const theme of themes) {
      await page.evaluate((themeKey) => {
        document.documentElement.setAttribute('data-theme', themeKey);
      }, theme.key);
      await page.waitForTimeout(320);
      const themeEvidence = await page.evaluate(() => {
        const scene = document.querySelector('[data-testid="health-record-figma-scene"]');
        const activeTab = document.querySelector('.health-record-section-tabs .paper-tab.is-active');
        const primaryButton = document.querySelector('.health-sleep-main-card__edit-button');
        return {
          accent: getComputedStyle(document.documentElement).getPropertyValue('--lm-paper-accent').trim(),
          sceneBackground: scene ? getComputedStyle(scene).backgroundColor : null,
          activeTabColor: activeTab ? getComputedStyle(activeTab).color : null,
          primaryButtonBackground: primaryButton ? getComputedStyle(primaryButton).backgroundColor : null,
        };
      });
      const expectedRgb = `rgb(${Number.parseInt(theme.accent.slice(1, 3), 16)}, ${Number.parseInt(theme.accent.slice(3, 5), 16)}, ${Number.parseInt(theme.accent.slice(5, 7), 16)})`;
      recordCheck(
        `theme ${theme.key}: accent follows and neutral paper stays`,
        themeEvidence.accent.toUpperCase() === theme.accent
          && themeEvidence.sceneBackground === paperBg
          && themeEvidence.primaryButtonBackground === expectedRgb,
        { ...themeEvidence, expectedRgb },
      );
      await capture(page, `health-sleep-theme-${theme.key}`);
    }
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'emerald'));
  }

  await context.close();
}

const healthImageRequests = healthAssetRequests.filter((request) => request.resourceType === 'image');
recordCheck('no health greenhouse image requests', healthImageRequests.length === 0, {
  imageRequests: healthImageRequests,
  moduleImports: healthAssetRequests.filter((request) => request.resourceType === 'script').length,
});
recordCheck(
  'no browser console errors',
  consoleErrors.length === 0,
  consoleErrors,
);
recordCheck('no page errors', pageErrors.length === 0, pageErrors);
recordCheck('no failed HTTP responses', failedResponses.length === 0, failedResponses);
recordCheck('expected screenshots captured', captures.length === expectedScreenshotCount, {
  expected: expectedScreenshotCount,
  captured: captures.length,
});

await browser.close();

const failedChecks = checks.filter((check) => !check.passed);
const metadata = {
  generatedAt: new Date().toISOString(),
  baseUrl,
  expectedScreenshotCount,
  capturedScreenshotCount: captures.length,
  checkCount: checks.length,
  failedCheckCount: failedChecks.length,
  anomalyCount: anomalies.length,
  themes,
  viewports,
  captures,
  checks,
  anomalies,
  consoleErrors,
  pageErrors,
  failedResponses,
  healthAssetRequests,
};
await writeFile(path.join(outputDir, 'metadata.json'), JSON.stringify(metadata, null, 2));
console.log(JSON.stringify({
  outputDir: path.relative(process.cwd(), outputDir).replaceAll('\\', '/'),
  expectedScreenshotCount,
  capturedScreenshotCount: captures.length,
  checkCount: checks.length,
  failedCheckCount: failedChecks.length,
  failedChecks: failedChecks.map((check) => check.name),
  anomalyCount: anomalies.length,
}, null, 2));

if (failedChecks.length > 0) process.exitCode = 1;
