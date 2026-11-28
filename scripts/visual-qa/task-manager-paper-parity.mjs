import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/task-manager-paper');
const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
  { width: 2048, height: 1152 },
];
const views = [
  { key: 'table', label: '列表' },
  { key: 'kanban', label: '看板' },
  { key: 'quadrant', label: '四象限' },
  { key: 'calendar', label: '日历' },
  { key: 'gantt', label: '甘特图' },
];
const themes = [
  { key: 'emerald', label: '翠叶', accent: '#2A8851' },
  { key: 'sunrise', label: '朝阳', accent: '#D98B16' },
  { key: 'sunset', label: '暮光', accent: '#7950C9' },
  { key: 'mist', label: '晨雾', accent: '#5E6C7D' },
  { key: 'sky', label: '晴空', accent: '#1688BE' },
];
const expectedScreenshotCount = 42;
const checks = [];
const captures = [];
const anomalies = [];
const expectedDiagnostics = [];
const platformFontEvidence = [];
const paperFontNames = /Segoe UI|PingFang SC|Microsoft YaHei|Noto Sans SC|OPPO Sans/i;
const forbiddenPlatformFontNames = /Nunito|Arial/i;
let browser;

const recordCheck = (name, passed, evidence) => {
  checks.push({ name, passed: Boolean(passed), evidence });
  if (!passed) anomalies.push({ type: 'contract', name, evidence });
};

const normalizeColor = (value) => {
  const match = value.match(/^#([0-9a-f]{6})$/i);
  if (!match) return value;
  const number = Number.parseInt(match[1], 16);
  return `rgb(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255})`;
};

const recordBrowserDiagnostics = (fixture, filename) => {
  const isExpectedDiagnostic = (message) => fixture.expectedLoadFailure
    && message.includes('task-paper-qa-load-failure');
  const consoleErrors = fixture.diagnostics.consoleErrors.filter((message) => !isExpectedDiagnostic(message));
  const pageErrors = fixture.diagnostics.pageErrors.filter((message) => !isExpectedDiagnostic(message));
  if (fixture.expectedLoadFailure) {
    expectedDiagnostics.push({ filename, reason: 'task-paper-qa-load-failure', diagnostics: fixture.diagnostics });
  }
  const diagnostics = { ...fixture.diagnostics, consoleErrors, pageErrors };
  if (diagnostics.pageErrors.length || diagnostics.consoleErrors.length || diagnostics.requestFailures.length) {
    anomalies.push({ type: 'browser-diagnostics', filename, diagnostics });
  }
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
      return [rect.x, rect.y, rect.width, rect.height, style.opacity, style.transform].join('|');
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
  await page.waitForTimeout(300);
};

const inspectPlatformFonts = async (page, selector, scope) => {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) throw new Error(`Platform font sample not found: ${selector}`);
    const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
    const fontCheck = await page.evaluate(() => ({
      oppo: document.fonts.check('15px "Segoe UI"', '任务管理'),
      noto: document.fonts.check('15px "PingFang SC"', '任务管理'),
      yahei: document.fonts.check('15px "Microsoft YaHei"', '任务管理'),
      status: document.fonts.status,
    }));
    const evidence = { scope, selector, fonts, fontCheck };
    platformFontEvidence.push(evidence);
    recordCheck(`${scope}: 中文实际平台字体命中`, fonts.length > 0
      && fonts.every((font) => paperFontNames.test(font.familyName)
        && !forbiddenPlatformFontNames.test(font.familyName) && font.glyphCount > 0), evidence);
  } finally {
    await session.detach();
  }
};

const inspectPage = (page) => page.evaluate(() => {
  const visible = (element) => {
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0
      && [...element.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0);
  };
  const box = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
  };
  const elementStyle = (element) => {
    if (!element) return null;
    const computed = getComputedStyle(element);
    return {
      backgroundColor: computed.backgroundColor,
      color: computed.color,
      borderColor: computed.borderColor,
      borderRightColor: computed.borderRightColor,
      borderBottomColor: computed.borderBottomColor,
      borderWidth: computed.borderWidth,
      borderRightWidth: computed.borderRightWidth,
      borderBottomWidth: computed.borderBottomWidth,
      borderRadius: computed.borderRadius,
      boxShadow: computed.boxShadow,
      backdropFilter: computed.backdropFilter,
      fontFamily: computed.fontFamily,
      fontSize: computed.fontSize,
      fontWeight: computed.fontWeight,
      lineHeight: computed.lineHeight,
      paddingLeft: computed.paddingLeft,
      paddingRight: computed.paddingRight,
      height: computed.height,
      opacity: computed.opacity,
      display: computed.display,
    };
  };
  const style = (selector) => elementStyle(document.querySelector(selector));
  const geometry = (selector) => box(document.querySelector(selector));
  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  const bodyStyle = getComputedStyle(document.body);
  const token = (name) => rootStyle.getPropertyValue(name).trim();
  const scene = document.querySelector('[data-testid="task-manager-figma-scene"]');
  const stage = document.querySelector('.task-manager-figma-scene__stage');
  const topBand = document.querySelector('[data-testid="task-manager-top-band"]');
  const toolbarGroups = [...document.querySelectorAll(
    '.task-manager-toolbar__views, .task-manager-toolbar__today, .task-manager-toolbar__actions',
  )];
  const toolbarChildren = toolbarGroups.map((element) => ({
    className: element.className,
    ...box(element),
    clipped: element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1,
  }));
  const toolbarBandBox = topBand?.getBoundingClientRect();
  const toolbarControls = [...(topBand?.querySelectorAll('button, [role="tab"]') ?? [])].filter(visible).map((element) => {
    const rect = element.getBoundingClientRect();
    return {
      label: element.getAttribute('aria-label') || element.textContent?.trim(),
      ...box(element),
      clippedByBand: Boolean(toolbarBandBox && (rect.left < toolbarBandBox.left - 1
        || rect.right > toolbarBandBox.right + 1 || rect.top < toolbarBandBox.top - 1 || rect.bottom > toolbarBandBox.bottom + 1)),
    };
  });
  const tableScroll = document.querySelector('[data-testid="task-manager-table-scroll"]');
  const rows = [...document.querySelectorAll('[data-testid="task-manager-table-row"]')];
  const scrollBox = tableScroll?.getBoundingClientRect();
  const headerCells = [...document.querySelectorAll('[data-testid="task-manager-table-header"] [data-column-key]')];
  const columnAlignment = rows.map((row) => {
    const cells = [...row.querySelectorAll('[data-column-key]')];
    return {
      row: row.getAttribute('data-testid'),
      cells: headerCells.map((header) => {
        const key = header.getAttribute('data-column-key');
        const body = cells.find((cell) => cell.getAttribute('data-column-key') === key);
        const headerBox = header.getBoundingClientRect();
        const bodyBox = body?.getBoundingClientRect();
        return {
          key,
          found: Boolean(body),
          deltaX: bodyBox ? Math.abs(headerBox.x - bodyBox.x) : null,
          deltaWidth: bodyBox ? Math.abs(headerBox.width - bodyBox.width) : null,
        };
      }),
    };
  });
  const stageBox = stage?.getBoundingClientRect();
  const horizontallyClippedChildren = [...(scene?.querySelectorAll('*') ?? [])].filter(visible).filter((element) => {
    if (!stageBox) return false;
    let current = element.parentElement;
    while (current && current !== stage) {
      if (['auto', 'scroll'].includes(getComputedStyle(current).overflowX)) return false;
      current = current.parentElement;
    }
    const rect = element.getBoundingClientRect();
    return rect.left < stageBox.left - 1 || rect.right > stageBox.right + 1;
  }).map((element) => ({
    className: String(element.className),
    text: element.textContent?.trim().slice(0, 40),
    ...box(element),
  }));
  const allowedScrollTestIds = new Set([
    'task-manager-table-scroll', 'task-manager-kanban-board-scroll',
    'task-manager-quadrant-scroll-q1', 'task-manager-quadrant-scroll-q2',
    'task-manager-quadrant-scroll-q3', 'task-manager-quadrant-scroll-q4',
    'task-manager-quadrant-scroll-someday', 'task-manager-calendar-scroll',
    'task-manager-date-task-popup-scroll', 'task-manager-gantt-scroll-container',
    'task-manager-filter-panel-scroll',
  ]);
  const scrollSelector = (element) => {
    const testId = element.getAttribute('data-testid');
    if (testId && (allowedScrollTestIds.has(testId) || testId.startsWith('task-manager-kanban-column-scroll-'))) return `[data-testid="${testId}"]`;
    if (element.matches('.greenhouse-modal__body.transient-scrollbars')) return '.greenhouse-modal__body.transient-scrollbars';
    return `${element.tagName.toLowerCase()}.${String(element.className).split(/\s+/).filter(Boolean).join('.')}`;
  };
  const isAllowedScroller = (element) => {
    const testId = element.getAttribute('data-testid');
    return Boolean(testId && (allowedScrollTestIds.has(testId) || testId.startsWith('task-manager-kanban-column-scroll-')))
      || element.matches('.greenhouse-modal__body.transient-scrollbars');
  };
  const scrollers = [...document.querySelectorAll('body *')].filter((element) => {
    const computed = getComputedStyle(element);
    return visible(element) && (['auto', 'scroll'].includes(computed.overflowY) || ['auto', 'scroll'].includes(computed.overflowX));
  });
  const overflowingScrollers = scrollers.filter((element) => (
    element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1
  )).map((element) => ({
    selector: scrollSelector(element),
    allowed: isAllowedScroller(element),
    ...box(element),
    clientWidth: element.clientWidth,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    scrollHeight: element.scrollHeight,
    overflowingChildren: isAllowedScroller(element) ? [] : [...element.children].filter((child) => {
      const rect = child.getBoundingClientRect();
      return rect.right > element.getBoundingClientRect().right + 1 || child.scrollWidth > element.clientWidth + 1;
    }).map((child) => {
      const computed = getComputedStyle(child);
      return {
        tag: child.tagName.toLowerCase(),
        className: child.className,
        text: child.textContent?.trim().slice(0, 40),
        ...box(child),
        clientWidth: child.clientWidth,
        scrollWidth: child.scrollWidth,
        paddingLeft: computed.paddingLeft,
        paddingRight: computed.paddingRight,
        boxSizing: computed.boxSizing,
        minWidth: computed.minWidth,
        fontFamily: computed.fontFamily,
        descendants: [...child.querySelectorAll('*')].filter((descendant) => {
          const descendantRect = descendant.getBoundingClientRect();
          return descendantRect.right > child.getBoundingClientRect().right + 1 || descendant.scrollWidth > child.clientWidth + 1;
        }).slice(0, 12).map((descendant) => {
          const descendantStyle = getComputedStyle(descendant);
          return {
            tag: descendant.tagName.toLowerCase(),
            className: descendant.className,
            text: descendant.textContent?.trim().slice(0, 30),
            ...box(descendant),
            clientWidth: descendant.clientWidth,
            scrollWidth: descendant.scrollWidth,
            display: descendantStyle.display,
            minWidth: descendantStyle.minWidth,
            width: descendantStyle.width,
            flexShrink: descendantStyle.flexShrink,
            whiteSpace: descendantStyle.whiteSpace,
            gridTemplateColumns: descendantStyle.gridTemplateColumns,
          };
        }),
      };
    }),
  }));
  const unexpectedScrollers = scrollers.filter((element) => !isAllowedScroller(element)
    && !(element.matches('.ant-picker-calendar-date-content, .markdown-editor-container, .block-editor-content')
      && element.scrollHeight <= element.clientHeight + 1
      && element.scrollWidth <= element.clientWidth + 1)
    && (scene?.contains(element) || element.closest('.greenhouse-modal__shell, .task-manager-paper-popover'))).map((element) => ({
      selector: scrollSelector(element),
      clientWidth: element.clientWidth,
      clientHeight: element.clientHeight,
      scrollWidth: element.scrollWidth,
      scrollHeight: element.scrollHeight,
    }));
  const controlFonts = [...(scene?.querySelectorAll('button, input, textarea, select') ?? [])]
    .filter(visible)
    .map((element) => ({ className: element.className, fontFamily: getComputedStyle(element).fontFamily }));
  const parseRgb = (value) => {
    const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    return match ? [...match.slice(1, 4).map(Number), match[4] === undefined ? 1 : Number(match[4])] : [0, 0, 0, 1];
  };
  const luminance = (rgb) => rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const composite = (foreground, background) => foreground.slice(0, 3).map((channel, index) => (
    channel * foreground[3] + background[index] * (1 - foreground[3])
  ));
  const resolveBackground = (element) => {
    const layers = [];
    for (let current = element; current; current = current.parentElement) {
      const color = parseRgb(getComputedStyle(current).backgroundColor);
      if (color[3] > 0) layers.push(color);
      if (color[3] === 1) break;
    }
    return layers.reverse().reduce((background, layer) => composite(layer, background), [255, 255, 255]);
  };
  const titleElement = [...document.querySelectorAll(
    '.task-manager-table-row__title, .task-manager-task-card__title, .task-manager-gantt__row-copy button, '
    + '.task-manager-calendar__task',
  )].find(visible);
  const titleStyle = titleElement ? elementStyle(titleElement) : null;
  const measureContrast = (element) => {
    const background = resolveBackground(element);
    const foreground = luminance(composite(parseRgb(getComputedStyle(element).color), background));
    const backgroundLuminance = luminance(background);
    return (Math.max(foreground, backgroundLuminance) + 0.05) / (Math.min(foreground, backgroundLuminance) + 0.05);
  };
  const contrastSamples = [
    {
      selector: '.task-manager-table-row__title, .task-manager-task-card__title, '
        + '.task-manager-gantt__row-copy button, .task-manager-calendar__task',
      kind: '标题',
      minimum: 7,
    },
    {
      selector: '.task-manager-table-row__description, .task-manager-empty-state__description',
      kind: '次级文字',
      minimum: 4.5,
    },
  ].flatMap(({ selector, kind, minimum }) => [...document.querySelectorAll(selector)]
    .filter(visible)
    .slice(0, 12)
    .map((element) => ({
      kind,
      minimum,
      text: element.textContent?.trim().slice(0, 60) ?? '',
      className: element.className,
      contrast: measureContrast(element),
    })));
  const contrast = titleStyle ? measureContrast(titleElement) : null;
  const hiddenGreenhouseLayers = [...document.querySelectorAll(
    '.greenhouse-modal__texture, .greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, '
    + '.greenhouse-modal__condensation-layer, .greenhouse-modal__vine, .greenhouse-modal__ripple',
  )];
  return {
    viewport: { width: innerWidth, height: innerHeight },
    theme: root.getAttribute('data-theme'),
    bodyBackground: bodyStyle.backgroundColor,
    bodyFont: bodyStyle.fontFamily,
    controlFonts,
    tokens: {
      background: token('--lm-paper-bg'), surface: token('--lm-paper-surface'),
      surfaceSubtle: token('--lm-paper-surface-subtle'), text: token('--lm-paper-text'),
      textSecondary: token('--lm-paper-text-secondary'), line: token('--lm-paper-line'),
      accent: token('--lm-paper-accent'), font: token('--lm-paper-font'),
    },
    horizontalOverflow: root.scrollWidth > root.clientWidth + 1 || bodyStyle.width !== 'auto' && document.body.scrollWidth > document.body.clientWidth + 1,
    pageOverflow: bodyStyle.overflowY === 'auto' || bodyStyle.overflowY === 'scroll',
    scene: { ...box(scene), material: scene?.getAttribute('data-material'), backgroundSource: scene?.getAttribute('data-background-source'), ...style('.task-manager-figma-scene') },
    stage: geometry('.task-manager-figma-scene__stage'),
    topBand: geometry('.task-manager-figma-scene__top-band'),
    contentSurface: geometry('[data-testid="lm-content-surface"]'),
    panel: geometry('.task-manager-view-panel'),
    toolbarStyle: style('.task-manager-figma-scene__top-band'),
    toolbarChildren,
    toolbarControls,
    toolbarClipped: toolbarChildren.some((child) => child.clipped || child.x < topBand?.getBoundingClientRect().x || child.right > topBand?.getBoundingClientRect().right)
      || toolbarControls.some((control) => control.clippedByBand),
    table: {
      scroll: geometry('[data-testid="task-manager-table-scroll"]'),
      clientWidth: tableScroll?.clientWidth,
      clientHeight: tableScroll?.clientHeight,
      scrollWidth: tableScroll?.scrollWidth,
      scrollHeight: tableScroll?.scrollHeight,
      rowHeights: rows.map((row) => row.getBoundingClientRect().height),
      visibleRows: rows.filter((row) => {
        const rect = row.getBoundingClientRect();
        return scrollBox && rect.top >= scrollBox.top - 1 && rect.bottom <= scrollBox.bottom + 1;
      }).length,
      partialRows: rows.filter((row) => {
        const rect = row.getBoundingClientRect();
        return scrollBox && rect.bottom > scrollBox.top + 1 && rect.top < scrollBox.bottom - 1;
      }).length,
      columnAlignment,
      row: style('[data-testid="task-manager-table-row"]'),
      title: titleStyle,
      description: style('.task-manager-table-row__description'),
      colorBar: style('.task-manager-table-row__color'),
      colorBarBox: geometry('.task-manager-table-row__color'),
      pill: style('[data-column-key="scene"] .task-manager-table-row__pill'),
      statusDot: style('.task-manager-table-row__status-dot'),
      actionIcon: style('.task-manager-table-row__actions .anticon'),
      progress: style('.task-manager-table-row__progress .ant-progress-track'),
      progressTrack: style('.task-manager-table-row__progress .ant-progress-rail'),
    },
    kanban: {
      column: style('.task-manager-kanban__column'),
      card: style('.task-manager-task-card'),
      columnScroll: geometry('.task-manager-kanban__column-scroll'),
      counts: [...document.querySelectorAll('.task-manager-kanban__badge')].map((element) => element.textContent.trim()),
      boardScroll: geometry('[data-testid="task-manager-kanban-board-scroll"]'),
    },
    quadrant: {
      cell: style('.task-manager-quadrant__cell'),
      header: style('.task-manager-quadrant__header'),
      counts: [...document.querySelectorAll('.task-manager-quadrant__count')].map((element) => element.textContent.trim()),
      cells: [...document.querySelectorAll('.task-manager-quadrant__cell')].map((element) => ({ id: element.getAttribute('data-testid'), ...box(element) })),
    },
    calendar: {
      surface: style('[data-testid="task-manager-calendar-scroll"]'),
      today: style('.task-manager-calendar .ant-picker-cell-today .ant-picker-cell-inner'),
      task: style('.task-manager-calendar__task'),
      more: style('.task-manager-calendar__more'),
      moreLabels: [...document.querySelectorAll('.task-manager-calendar__more')].map((element) => element.textContent.trim()),
      gridCell: style('.task-manager-calendar .ant-picker-content td'),
      denseCells: [...document.querySelectorAll('.task-manager-calendar__date-cell')]
        .filter((cell) => cell.querySelector('.task-manager-calendar__more'))
        .map((cell) => ({
          clientHeight: cell.clientHeight,
          scrollHeight: cell.scrollHeight,
          contentClientHeight: cell.querySelector('.ant-picker-calendar-date-content')?.clientHeight ?? null,
          contentScrollHeight: cell.querySelector('.ant-picker-calendar-date-content')?.scrollHeight ?? null,
        })),
    },
    gantt: {
      scroll: geometry('[data-testid="task-manager-gantt-scroll-container"]'),
      content: geometry('[data-testid="task-gantt-content"]'),
      label: style('[data-testid="task-gantt-header-label"]'),
      day: style('.task-manager-gantt__header-day:not(.task-manager-gantt__header-day--weekend):not(.task-manager-gantt__header-day--today)'),
      weekend: style('.task-manager-gantt__grid-day--weekend:not(.task-manager-gantt__grid-day--today)'),
      today: style('.task-manager-gantt__grid-day--today'),
      gridWeekend: style('.task-manager-gantt__grid-day--weekend:not(.task-manager-gantt__grid-day--today)'),
      segment: style('.task-manager-gantt__segment'),
      resizeHandle: geometry('[data-testid="task-gantt-label-resize-handle"]'),
    },
    overlays: {
      modal: style('.greenhouse-modal__shell'),
      popover: style('.ant-popover-container'),
      tooltip: style('.ant-tooltip-container'),
      popconfirm: style('.ant-popconfirm .ant-popover-container'),
      dropdown: style('.ant-select-dropdown'),
    },
    visibleDecorations: [...document.querySelectorAll(
      '.task-manager-scene__decoration, .task-manager-figma-scene__decoration, .greenhouse-modal__texture, '
      + '.greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, .greenhouse-modal__condensation-layer, '
      + '.greenhouse-modal__vine, .greenhouse-modal__ripple',
    )].filter(visible).map((element) => element.className),
    greenhouseLayerCount: hiddenGreenhouseLayers.length,
    greenhouseLayerDisplays: hiddenGreenhouseLayers.map((element) => getComputedStyle(element).display),
    titleContrast: contrast,
    contrastSamples,
    titleIsSecondary: titleElement?.classList.contains('task-manager-empty-state__description') ?? false,
    emptyIconSource: document.querySelector('.task-manager-empty-state__icon')?.getAttribute('src') ?? null,
    homeTaskIconSource: document.querySelector('.task-manager-today-progress img')?.getAttribute('src') ?? null,
    overflowingScrollers,
    unexpectedScrollers,
    horizontallyClippedChildren,
    chineseText: document.body.innerText.includes('任务') && document.body.innerText.includes('新建任务'),
    visibleStatusEnumTokens: document.body.innerText.match(/\b(?:todo|in_progress|not_started|completed|blocked|in_review)\b/gi) ?? [],
    imageSources: [...document.querySelectorAll('[data-testid="task-manager-figma-scene"] img')].map((image) => image.getAttribute('src')),
  };
});

const assertBase = (inspection, scope, viewport) => {
  recordCheck(`${scope}: 暖白纸面`, inspection.bodyBackground === 'rgb(251, 249, 246)'
    && inspection.scene.backgroundSource === 'paper' && inspection.scene.backgroundColor === 'rgb(251, 249, 246)', inspection.scene);
  recordCheck(`${scope}: 中性 token`, inspection.tokens.background === '#FBF9F6'
    && inspection.tokens.surface === '#FFFFFF' && inspection.tokens.text === '#1B1C1A'
    && inspection.tokens.line === 'rgba(27, 28, 26, 0.10)', inspection.tokens);
  recordCheck(`${scope}: 纸面字体`, [inspection.bodyFont, inspection.tokens.font].every((font) => font.includes('Segoe UI')
    && font.includes('PingFang SC') && font.includes('Microsoft YaHei')
    && !font.includes('Nunito')), inspection.bodyFont);
  recordCheck(`${scope}: 页面控件纸面字体`, inspection.controlFonts.length > 0
    && inspection.controlFonts.every((entry) => entry.fontFamily.includes('Segoe UI')
      && !entry.fontFamily.includes('Nunito')),
  {
    sampledCount: inspection.controlFonts.length,
    fontFamilies: [...new Set(inspection.controlFonts.map((entry) => entry.fontFamily))],
    failures: inspection.controlFonts.filter((entry) => !entry.fontFamily.includes('Segoe UI')
      || entry.fontFamily.includes('Nunito') || entry.fontFamily.includes('Segoe UI')),
  });
  recordCheck(`${scope}: 页面无横向溢出`, !inspection.horizontalOverflow, inspection.viewport);
  recordCheck(`${scope}: 页面自身不滚动`, !inspection.pageOverflow, inspection.pageOverflow);
  const expectedStageX = inspection.stage.width >= 1500
    ? inspection.contentSurface.x + (inspection.contentSurface.width - inspection.stage.width) / 2
    : inspection.contentSurface.x + 16;
  recordCheck(`${scope}: 工作台 16px gutter / max1500`, Math.abs(inspection.stage.width - Math.min(inspection.contentSurface.width - 32, 1500)) <= 2
    && Math.abs(inspection.stage.x - expectedStageX) <= 2, { surface: inspection.contentSurface, stage: inspection.stage, expectedStageX });
  const expectedToolbarControls = ['列表', '看板', '四象限', '日历', '甘特图', '筛选', '回收站', '新建任务'];
  const toolbarLabels = inspection.toolbarControls.map((control) => control.label?.trim());
  recordCheck(`${scope}: 工具栏控件完整`, expectedToolbarControls.every((label) => toolbarLabels.includes(label)), inspection.toolbarControls);
  recordCheck(`${scope}: 工具栏不裁切`, !inspection.toolbarClipped
    && inspection.toolbarControls.every((control) => !control.clippedByBand), inspection.toolbarControls);
  recordCheck(`${scope}: 平面 12px 工具带`, inspection.toolbarStyle.borderRadius === '12px'
    && inspection.toolbarStyle.backdropFilter === 'none' && inspection.toolbarStyle.backgroundColor === 'rgb(255, 255, 255)', inspection.toolbarStyle);
  recordCheck(`${scope}: 无可见温室装饰`, inspection.visibleDecorations.length === 0, inspection.visibleDecorations);
  recordCheck(`${scope}: 中文文案`, inspection.chineseText && inspection.visibleStatusEnumTokens.length === 0, {
    chineseText: inspection.chineseText,
    visibleStatusEnumTokens: inspection.visibleStatusEnumTokens,
  });
  recordCheck(`${scope}: 标题与次级文字对比度`, inspection.contrastSamples.length > 0
    && inspection.contrastSamples.every((sample) => sample.contrast >= sample.minimum),
  inspection.contrastSamples.filter((sample) => sample.contrast < sample.minimum));
  recordCheck(`${scope}: 场景内无横向裁切`, inspection.horizontallyClippedChildren.length === 0, inspection.horizontallyClippedChildren);
  recordCheck(`${scope}: 滚动白名单`, inspection.overflowingScrollers.every((entry) => entry.allowed)
    && inspection.unexpectedScrollers.length === 0, {
      overflowing: inspection.overflowingScrollers,
      unexpected: inspection.unexpectedScrollers,
    });
};

const assertView = (inspection, view, scope, viewport) => {
  if (view === 'table') {
    const table = inspection.table;
    recordCheck(`${scope}: 锁定 74px 行高`, table.rowHeights.length >= 10 && table.rowHeights.every((height) => height === 74), table.rowHeights);
    recordCheck(`${scope}: 24px 行内边距`, table.row.paddingLeft === '24px' && table.row.paddingRight === '24px', table.row);
    recordCheck(`${scope}: 15px/600 标题`, table.title.fontSize === '15px' && table.title.fontWeight === '600', table.title);
    recordCheck(`${scope}: 12px 次级描述`, table.description.fontSize === '12px', table.description);
    recordCheck(`${scope}: 12px 描边标签`, table.pill.fontSize === '12px' && table.pill.borderWidth === '1px', table.pill);
    recordCheck(`${scope}: 状态圆点`, table.statusDot.borderRadius === '50%', table.statusDot);
    recordCheck(`${scope}: 20px 线性操作图标`, table.actionIcon.fontSize === '20px', table.actionIcon);
    recordCheck(`${scope}: 4px accent 进度条 / 暖灰轨道`, table.progress?.height === '4px'
      && table.progress.backgroundColor === normalizeColor(inspection.tokens.accent)
      && table.progressTrack.height === '4px'
      && table.progressTrack.backgroundColor === 'rgba(27, 28, 26, 0.1)', { progress: table.progress, track: table.progressTrack });
    recordCheck(`${scope}: 2–4px 任务色条`, table.colorBarBox?.width >= 2 && table.colorBarBox.width <= 4, table.colorBarBox);
    recordCheck(`${scope}: 表头表体同源列宽`, table.columnAlignment.length > 0
      && table.columnAlignment.every((row) => row.cells.length > 0
        && row.cells.every((column) => column.found
          && column.deltaX !== null && column.deltaX <= 1
          && column.deltaWidth !== null && column.deltaWidth <= 1)), table.columnAlignment);
    recordCheck(`${scope}: 表体独立纵向滚动`, table.scrollHeight > table.clientHeight && table.scrollWidth <= table.clientWidth + 1, {
      clientHeight: table.clientHeight, scrollHeight: table.scrollHeight, clientWidth: table.clientWidth, scrollWidth: table.scrollWidth,
    });
    if (viewport.width === 1220) {
      recordCheck(`${scope}: 1220 每屏约 7 行`, table.visibleRows >= 7 && table.visibleRows <= 8, table.visibleRows);
    }
  }
  if (view === 'kanban') {
    recordCheck(`${scope}: 暖灰托盘白卡`, inspection.kanban.column.backgroundColor === 'rgb(246, 243, 238)'
      && inspection.kanban.card.backgroundColor === 'rgb(255, 255, 255)'
      && inspection.kanban.column.backdropFilter === 'none'
      && inspection.kanban.card.backdropFilter === 'none', { column: inspection.kanban.column, card: inspection.kanban.card });
    recordCheck(`${scope}: 列头计数含 0`, inspection.kanban.counts.length === 4 && inspection.kanban.counts.includes('0'), inspection.kanban.counts);
  }
  if (view === 'quadrant') {
    recordCheck(`${scope}: 白色五格轻表头`, inspection.quadrant.cells.length === 5
      && inspection.quadrant.cell.backgroundColor === 'rgb(255, 255, 255)'
      && inspection.quadrant.header.backgroundColor === 'rgb(246, 243, 238)'
      && inspection.quadrant.cell.backdropFilter === 'none'
      && inspection.quadrant.header.backdropFilter === 'none', inspection.quadrant);
    recordCheck(`${scope}: 象限计数含 0`, inspection.quadrant.counts.length === 5 && inspection.quadrant.counts.includes('0'), inspection.quadrant.counts);
  }
  if (view === 'calendar') {
    recordCheck(`${scope}: 白日历暖灰网格`, inspection.calendar.surface.backgroundColor === 'rgb(255, 255, 255)'
      && inspection.calendar.gridCell.borderRightWidth === '1px'
      && inspection.calendar.gridCell.borderBottomWidth === '1px'
      && inspection.calendar.gridCell.borderRightColor === 'rgba(27, 28, 26, 0.1)'
      && inspection.calendar.gridCell.borderBottomColor === 'rgba(27, 28, 26, 0.1)', {
        surface: inspection.calendar.surface,
        gridCell: inspection.calendar.gridCell,
      });
    recordCheck(`${scope}: 今天轻绿`, inspection.calendar.today.backgroundColor === 'rgb(237, 245, 236)', inspection.calendar.today);
    recordCheck(`${scope}: 12px 任务 chip`, inspection.calendar.task.fontSize === '12px' && inspection.calendar.task.borderWidth === '1px', inspection.calendar.task);
    recordCheck(`${scope}: 更多小框`, inspection.calendar.moreLabels.some((label) => /更多 \d+/.test(label))
      && inspection.calendar.more.fontSize === '12px', inspection.calendar.moreLabels);
    recordCheck(`${scope}: 密集日历格无溢出`, inspection.calendar.denseCells.length > 0
      && inspection.calendar.denseCells.every((cell) => cell.scrollHeight <= cell.clientHeight + 1
        && cell.contentScrollHeight <= cell.contentClientHeight + 1), inspection.calendar.denseCells);
  }
  if (view === 'gantt') {
    recordCheck(`${scope}: 白色时间轴`, inspection.gantt.day.backgroundColor === 'rgb(255, 255, 255)'
      && inspection.gantt.day.borderRightWidth === '1px'
      && inspection.gantt.day.borderRightColor === 'rgba(27, 28, 26, 0.1)', inspection.gantt.day);
    recordCheck(`${scope}: 周末浅暖灰`, inspection.gantt.weekend.backgroundColor === 'rgb(246, 243, 238)'
      && inspection.gantt.weekend.borderRightWidth === '1px'
      && inspection.gantt.weekend.borderRightColor === 'rgba(27, 28, 26, 0.1)', inspection.gantt.weekend);
    recordCheck(`${scope}: 今天浅绿`, inspection.gantt.today.backgroundColor === 'rgb(237, 245, 236)', inspection.gantt.today);
    recordCheck(`${scope}: 左列浅暖灰`, inspection.gantt.label.backgroundColor === 'rgb(246, 243, 238)'
      && inspection.gantt.day.backdropFilter === 'none'
      && inspection.gantt.weekend.backdropFilter === 'none'
      && inspection.gantt.today.backdropFilter === 'none'
      && inspection.gantt.label.backdropFilter === 'none', inspection.gantt);
    recordCheck(`${scope}: 双向滚动与左列拖拽`, inspection.gantt.scroll.width > 0 && inspection.gantt.resizeHandle.width > 0, inspection.gantt);
  }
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
  await context.addInitScript(({ empty: isEmpty, loading: isLoading, loadFailure }) => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    localStorage.removeItem('sidebarOrder');
    const storageKey = 'lmPaperVisualSettings';
    const state = {
      settings: JSON.parse(localStorage.getItem(storageKey) ?? 'null'),
      tasks: [],
      deletedTasks: [],
      taskOccurrences: [],
      journals: {},
      countdowns: [],
      progressRecords: [],
      aiChatSessions: [],
      aiChatMessages: [],
      aiActionProposals: [],
      aiActionExecutions: [],
      syncState: {
        deviceId: 'task-manager-paper-visual-fixture', lastPullAt: null, lastPushAt: null,
        lastSuccessfulSyncAt: null, deviceRegisteredAt: null, pushCursor: null, pullCursor: null,
        pullEchoes: {}, pendingOutboxCount: 0, syncEnabled: false,
      },
    };
    const date = (offset) => {
      const value = new Date(2026, 5, 20 + offset, 12, 0, 0);
      return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    };
    if (!isEmpty) {
      const scenes = ['study', 'life', 'internship', 'club', 'self_growth', 'finance'];
      const quadrants = ['q1', 'q2', 'q4'];
      const statuses = ['todo', 'in_review', 'blocked'];
      const colors = ['#2A8851', '#D98B16', '#7950C9', '#1688BE'];
      state.tasks = Array.from({ length: 18 }, (_, index) => ({
        id: `paper-task-${index + 1}`,
        title: ['整理论文实验数据', '完成产品评审纪要', '准备英语课堂展示', '核对本周预算', '阅读架构设计资料', '更新个人成长计划'][index % 6],
        description: '将关键结论、待办事项与下一步安排整理到任务描述中，确保信息可以快速交接。',
        status: statuses[index % statuses.length],
        scene: scenes[index % scenes.length],
        quadrant: quadrants[index % quadrants.length],
        priority: ['high', 'medium', 'low'][index % 3],
        isDailyPlan: index < 12,
        planDate: date(0),
        dateMode: index % 2 ? 'range' : 'single',
        startDate: date(index % 7),
        endDate: date(index % 7 + 5),
        startTime: `${String(8 + index % 8).padStart(2, '0')}:00`,
        estimatedTime: 60,
        timeSpent: index * 3,
        progress: (index * 7) % 101,
        color: colors[index % colors.length],
        createdAt: '2026-06-01T09:00:00+08:00',
        updatedAt: '2026-06-20T09:00:00+08:00',
      }));
      state.tasks[1] = {
        ...state.tasks[1],
        title: '推进阶段型项目任务',
        dateMode: 'progress',
        startDate: '2026-06-01',
        endDate: '2026-06-30',
        progressConfig: { type: 'count', total: 20, unit: '项', currentCount: 8 },
        projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
      };
      state.tasks.push({
        ...state.tasks[0],
        id: 'paper-deleted-task',
        title: '已归档的纸面任务',
        deletedAt: '2026-06-19T09:00:00+08:00',
      });
    }
    const persistedTasks = sessionStorage.getItem('lmPaperQaTasks');
    if (!isEmpty && persistedTasks) state.tasks = JSON.parse(persistedTasks);
    window.electronAPI = {
      getStartupSnapshot: () => ({ showSplashScreen: false }),
      dbRead: async () => {
        window.__taskPaperDbReadTrace ??= [];
        window.__taskPaperDbReadTrace.push({ consumed: window.__taskPaperLoadFailureConsumed === true, at: Date.now() });
        if (isLoading) return new Promise(() => {});
        if (loadFailure && window.__taskPaperFailTaskManagerRead
          && document.querySelector('[data-testid="task-manager-figma-scene"]')
          && !window.__taskPaperLoadFailureConsumed) {
          window.__taskPaperFailTaskManagerRead = false;
          window.__taskPaperLoadFailureConsumed = true;
          throw new Error('task-paper-qa-load-failure');
        }
        if (loadFailure && window.__taskPaperLoadFailureConsumed) {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        return { ...state };
      },
      dbUpdate: async (key, value) => {
        if (key === 'tasks') {
          const previousById = new Map(state.tasks.map((task) => [task.id, task]));
          const nextById = new Map(value.map((task) => [task.id, task]));
          const createdIds = value.filter((task) => !previousById.has(task.id)).map((task) => task.id);
          const updatedIds = value.filter((task) => {
            const previous = previousById.get(task.id);
            return previous && JSON.stringify(previous) !== JSON.stringify(task);
          }).map((task) => task.id);
          const removedIds = state.tasks.filter((task) => !nextById.has(task.id)).map((task) => task.id);
          window.__taskPaperMutations = {
            ...window.__taskPaperMutations,
            create: (window.__taskPaperMutations?.create ?? 0) + createdIds.length,
            update: (window.__taskPaperMutations?.update ?? 0) + updatedIds.length,
            delete: (window.__taskPaperMutations?.delete ?? 0) + removedIds.length,
            writeCount: (window.__taskPaperMutations?.writeCount ?? 0) + 1,
            lastTask: value.find((task) => createdIds.includes(task.id) || updatedIds.includes(task.id)) ?? null,
            createdIds: [...(window.__taskPaperMutations?.createdIds ?? []), ...createdIds],
            updatedIds: [...(window.__taskPaperMutations?.updatedIds ?? []), ...updatedIds],
            removedIds: [...(window.__taskPaperMutations?.removedIds ?? []), ...removedIds],
          };
        }
        state[key] = value;
        if (key === 'tasks') sessionStorage.setItem('lmPaperQaTasks', JSON.stringify(value));
        if (key === 'settings') localStorage.setItem(storageKey, JSON.stringify(value));
        return { ...state };
      },
      syncStateRead: async () => ({ ...state.syncState }),
      syncStateUpdate: async (patch) => Object.assign(state.syncState, patch),
      authSessionRead: async () => ({ session: null, updatedAt: null }),
      taskCreate: async (task) => {
        window.__taskPaperMutations = { ...window.__taskPaperMutations, create: (window.__taskPaperMutations?.create ?? 0) + 1 };
        return { ...task, id: 'qa-created-task' };
      },
      taskUpdate: async (task) => {
        window.__taskPaperMutations = { ...window.__taskPaperMutations, update: (window.__taskPaperMutations?.update ?? 0) + 1 };
        return task;
      },
      taskDelete: async () => {
        window.__taskPaperMutations = { ...window.__taskPaperMutations, delete: (window.__taskPaperMutations?.delete ?? 0) + 1 };
      },
    };
  }, options);
  const page = await context.newPage();
  const diagnostics = { pageErrors: [], consoleErrors: [], requestFailures: [], requests: [] };
  page.on('pageerror', (error) => diagnostics.pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.consoleErrors.push(message.text());
  });
  page.on('requestfailed', (request) => diagnostics.requestFailures.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`));
  page.on('request', (request) => diagnostics.requests.push(request.url()));
  await page.clock.install({ time: new Date('2026-06-20T09:00:00+08:00') });
  await page.goto(`${baseUrl}/?lmVisualPage=paper`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  if (options.loadFailure) {
    await page.evaluate(() => {
      window.__taskPaperFailTaskManagerRead = true;
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated'));
    });
  }
  await page.getByTestId('sidebar-nav-2').click();
  const stateSelector = options.loading
    ? '.task-manager-loading-state'
    : options.loadFailure
      ? '[data-testid="task-manager-error-state"]'
      : '[data-testid="task-manager-figma-scene"]';
  await page.locator(stateSelector).waitFor({ state: 'visible', timeout: 30_000 });
  if (!options.loading && !options.loadFailure) {
    const animationEvidence = await page.getByTestId('task-manager-figma-scene').evaluate((element) => ({
      computed: { name: getComputedStyle(element).animationName, duration: getComputedStyle(element).animationDuration },
      active: element.getAnimations().map((animation) => ({
        name: animation.animationName,
        duration: animation.effect?.getComputedTiming().duration ?? null,
        currentTime: animation.currentTime,
        playState: animation.playState,
      })),
    }));
    const paperEnter = animationEvidence.active.find((animation) => animation.name === 'task-manager-paper-enter');
    const duration = paperEnter ? Number(paperEnter.duration) : Number.parseFloat(animationEvidence.computed.duration);
    recordCheck('进入任务管理: 纸面短淡入', animationEvidence.computed.name === 'task-manager-paper-enter'
      && duration > 0 && duration <= 300, animationEvidence);
  }
  return { context, page, diagnostics, expectedLoadFailure: Boolean(options.loadFailure) };
};

const capture = async (fixture, filename, title, scope, viewport) => {
  await settlePage(fixture.page);
  const inspection = await inspectPage(fixture.page);
  const screenshotPath = path.join(outputDir, filename);
  await fixture.page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
  captures.push({ title, filename, screenshotPath, inspection });
  assertBase(inspection, scope, viewport);
  const forbiddenRequests = fixture.diagnostics.requests.filter((url) => /figma-greenhouse[\\/]task-manager/i.test(url));
  recordCheck(`${scope}: 无任务管理温室素材请求`, forbiddenRequests.length === 0, forbiddenRequests);
  recordBrowserDiagnostics(fixture, filename);
  console.log(`[task-paper-qa] captured: ${filename}`);
  return inspection;
};

const switchView = async (page, view) => {
  await page.getByRole('tab', { name: view.label, exact: true }).click();
  const selector = {
    table: '[data-testid="task-manager-table-view"]',
    kanban: '[data-testid="task-manager-kanban-board-scroll"]',
    quadrant: '[data-testid="task-manager-quadrant-someday"]',
    calendar: '[data-testid="task-manager-calendar-scroll"]',
    gantt: '[data-testid="task-manager-gantt-scroll-container"]',
  }[view.key];
  await waitForStableBox(page, selector);
};

const assertPaperSurface = (scope, surface, radius) => {
  recordCheck(`${scope}: 白色纸面`, surface?.backgroundColor === 'rgb(255, 255, 255)', surface);
  recordCheck(`${scope}: 纸面圆角`, surface?.borderRadius === radius, surface?.borderRadius);
  recordCheck(`${scope}: 无玻璃模糊`, surface?.backdropFilter === 'none', surface?.backdropFilter);
  recordCheck(`${scope}: Portal 纸面字体`, surface?.fontFamily.includes('Segoe UI') && !surface.fontFamily.includes('Nunito'), surface?.fontFamily);
};

const dragTask = async (page, cardSelector, targetSelector) => {
  const card = page.locator(cardSelector).first();
  await card.scrollIntoViewIfNeeded();
  const handle = card.locator('.task-manager-draggable-task-card__handle');
  const target = page.locator(targetSelector).first();
  await target.scrollIntoViewIfNeeded();
  const sourceBox = await handle.boundingBox();
  const targetBox = await target.boundingBox();
  if (!sourceBox || !targetBox) throw new Error(`Missing drag geometry: ${cardSelector} -> ${targetSelector}`);
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2 - 8, { steps: 4 });
  await page.mouse.move(targetBox.x + Math.min(40, targetBox.width / 2), targetBox.y + Math.min(60, targetBox.height / 2), { steps: 16 });
  await page.mouse.up();
};

const runInteractionChecks = async () => {
  const fixture = await createFixture(viewports[0]);
  try {
    await waitForStableBox(fixture.page, '[data-testid="task-manager-table-view"]');
    const titles = () => fixture.page.locator('[data-testid="task-manager-table-row"] .task-manager-table-row__title').allTextContents();
    const initialTitles = await titles();
    const taskSort = fixture.page.locator('[data-column-key="task"] .task-manager-table-header__sort');
    await taskSort.click();
    const ascendingTitles = await titles();
    await taskSort.click();
    const descendingTitles = await titles();
    recordCheck('列表交互: 标题双向排序', initialTitles.join('|') !== ascendingTitles.join('|')
      && ascendingTitles.join('|') === [...descendingTitles].reverse().join('|')
      && await taskSort.getAttribute('aria-sort') === 'descending', { initialTitles, ascendingTitles, descendingTitles });

    const measureTableGeometry = () => fixture.page.evaluate(() => {
      const body = document.querySelector('[data-testid="task-manager-table-scroll"]');
      const header = document.querySelector('[data-testid="task-manager-table-header-viewport"]');
      const headerCells = [...document.querySelectorAll('[data-testid="task-manager-table-header"] [data-column-key]')];
      const bodyCells = [...document.querySelectorAll('[data-testid="task-manager-table-row"]:first-child [data-column-key]')];
      return {
        frameWidth: document.querySelector('[data-testid="task-manager-list-card"]')?.clientWidth,
        template: document.querySelector('[data-testid="task-manager-table-header"]')?.getAttribute('data-column-template'),
        bodyClientWidth: body?.clientWidth,
        bodyScrollWidth: body?.scrollWidth,
        bodyScrollLeft: body?.scrollLeft,
        headerScrollLeft: header?.scrollLeft,
        taskWidth: headerCells.find((cell) => cell.getAttribute('data-column-key') === 'task')?.getBoundingClientRect().width,
        maxDeltaX: Math.max(...headerCells.map((cell) => {
          const key = cell.getAttribute('data-column-key');
          const counterpart = bodyCells.find((candidate) => candidate.getAttribute('data-column-key') === key);
          return counterpart ? Math.abs(cell.getBoundingClientRect().x - counterpart.getBoundingClientRect().x) : Number.POSITIVE_INFINITY;
        })),
        maxDeltaWidth: Math.max(...headerCells.map((cell) => {
          const key = cell.getAttribute('data-column-key');
          const counterpart = bodyCells.find((candidate) => candidate.getAttribute('data-column-key') === key);
          return counterpart ? Math.abs(cell.getBoundingClientRect().width - counterpart.getBoundingClientRect().width) : Number.POSITIVE_INFINITY;
        })),
      };
    });
    const initialGeometry = await measureTableGeometry();
    const taskResizeHandle = fixture.page.locator('[data-column-key="task"] .task-manager-table-header__resize-handle');
    const taskHandleBox = await taskResizeHandle.boundingBox();
    if (!taskHandleBox) throw new Error('Missing task column resize handle');
    await fixture.page.mouse.move(taskHandleBox.x + taskHandleBox.width / 2, taskHandleBox.y + taskHandleBox.height / 2);
    await fixture.page.mouse.down();
    await fixture.page.mouse.move(taskHandleBox.x + taskHandleBox.width / 2 + 212, taskHandleBox.y + taskHandleBox.height / 2, { steps: 10 });
    await fixture.page.mouse.up();
    await fixture.page.waitForFunction(() => document.querySelector('[data-column-key="task"] [role="separator"]')?.getAttribute('aria-valuenow') === '520');
    const resizedGeometry = await measureTableGeometry();
    recordCheck('列表交互: 指针拖拽列宽', resizedGeometry.taskWidth > initialGeometry.taskWidth
      && resizedGeometry.maxDeltaX <= 1 && resizedGeometry.maxDeltaWidth <= 1, { initialGeometry, resizedGeometry });

    await fixture.page.setViewportSize({ width: 1920, height: 1080 });
    await fixture.page.waitForFunction(() => {
      const cell = document.querySelector('[data-testid="task-manager-table-header"] [data-column-key="task"]');
      return cell && Math.abs(cell.getBoundingClientRect().width - 520) <= 1;
    });
    const wideGeometry = await measureTableGeometry();
    await fixture.page.setViewportSize({ width: 1180, height: 860 });
    await fixture.page.waitForFunction(() => {
      const cell = document.querySelector('[data-testid="task-manager-table-header"] [data-column-key="task"]');
      return cell && cell.getBoundingClientRect().width < 519;
    });
    const compressedGeometry = await measureTableGeometry();
    recordCheck('列表交互: ResizeObserver 实时压缩列宽', wideGeometry.taskWidth > compressedGeometry.taskWidth
      && compressedGeometry.frameWidth < wideGeometry.frameWidth
      && compressedGeometry.maxDeltaX <= 1 && compressedGeometry.maxDeltaWidth <= 1, { wideGeometry, compressedGeometry });

    await fixture.page.setViewportSize({ width: 700, height: 800 });
    await fixture.page.waitForFunction(() => {
      const body = document.querySelector('[data-testid="task-manager-table-scroll"]');
      return body && body.scrollWidth > body.clientWidth + 1;
    });
    await fixture.page.getByTestId('task-manager-table-scroll').evaluate((element) => { element.scrollLeft = 160; });
    await fixture.page.waitForFunction(() => {
      const body = document.querySelector('[data-testid="task-manager-table-scroll"]');
      const header = document.querySelector('[data-testid="task-manager-table-header-viewport"]');
      return body && header && body.scrollLeft > 0 && Math.abs(body.scrollLeft - header.scrollLeft) <= 1;
    });
    const syncedGeometry = await measureTableGeometry();
    recordCheck('列表交互: 横向滚动表头同步', syncedGeometry.bodyScrollLeft > 0
      && syncedGeometry.bodyScrollLeft === syncedGeometry.headerScrollLeft
      && syncedGeometry.maxDeltaX <= 1 && syncedGeometry.maxDeltaWidth <= 1, syncedGeometry);
    await fixture.page.setViewportSize({ width: 1220, height: 800 });
    await fixture.page.getByTestId('task-manager-table-scroll').evaluate((element) => { element.scrollLeft = 0; });

    await fixture.page.getByRole('button', { name: '筛选', exact: true }).click();
    const objectField = fixture.page.locator('.task-manager-filter-panel__field').filter({ hasText: '对象类型' });
    await objectField.locator('.ant-select').click();
    await fixture.page.locator('.ant-select-item-option').filter({ hasText: '项目' }).click();
    await fixture.page.waitForFunction(() => document.querySelectorAll('[data-testid="task-manager-table-row"]').length === 1);
    const filteredTitles = await titles();
    recordCheck('列表交互: 筛选即时应用', filteredTitles.length === 1 && filteredTitles[0] === '推进阶段型项目任务', filteredTitles);
    await objectField.locator('.ant-select').click();
    await fixture.page.locator('.ant-select-item-option').filter({ hasText: '全部对象' }).click();
    await fixture.page.waitForFunction(() => document.querySelectorAll('[data-testid="task-manager-table-row"]').length > 1);
    await fixture.page.getByRole('button', { name: '筛选', exact: true }).click();

    await switchView(fixture.page, views[1]);
    await dragTask(fixture.page, '[data-rfd-draggable-id="paper-task-1"]', '[data-testid="task-kanban-column-completed"]');
    await fixture.page.waitForFunction(() => window.__taskPaperMutations?.lastTask?.id === 'paper-task-1'
      && window.__taskPaperMutations?.lastTask?.status === 'completed');
    const kanbanMutation = await fixture.page.evaluate(() => window.__taskPaperMutations.lastTask);
    recordCheck('看板交互: 拖拽状态持久化', kanbanMutation.status === 'completed', kanbanMutation);

    await switchView(fixture.page, views[2]);
    await dragTask(fixture.page, '[data-rfd-draggable-id="paper-task-3"]', '[data-testid="task-manager-quadrant-q1"]');
    await fixture.page.waitForFunction(() => window.__taskPaperMutations?.lastTask?.id === 'paper-task-3'
      && window.__taskPaperMutations?.lastTask?.quadrant === 'q1');
    const quadrantMutation = await fixture.page.evaluate(() => window.__taskPaperMutations.lastTask);
    recordCheck('四象限交互: 拖拽象限持久化', quadrantMutation.quadrant === 'q1', quadrantMutation);

    await fixture.page.reload({ waitUntil: 'domcontentloaded' });
    await fixture.page.getByTestId('home-summary-hero').waitFor({ state: 'visible', timeout: 30_000 });
    await fixture.page.getByTestId('sidebar-nav-2').click();
    await waitForStableBox(fixture.page, '[data-testid="task-manager-table-view"]');
    await switchView(fixture.page, views[1]);
    const kanbanReloadState = await fixture.page.getByTestId('task-kanban-column-completed')
      .locator('[data-rfd-draggable-id="paper-task-1"]').count();
    recordCheck('看板交互: 拖拽状态重载后保留', kanbanReloadState === 1, { kanbanReloadState });
    await switchView(fixture.page, views[2]);
    const quadrantReloadState = await fixture.page.getByTestId('task-manager-quadrant-q1')
      .locator('[data-rfd-draggable-id="paper-task-3"]').count();
    recordCheck('四象限交互: 拖拽象限重载后保留', quadrantReloadState === 1, { quadrantReloadState });

    await switchView(fixture.page, views[3]);
    const more = fixture.page.locator('.task-manager-calendar__more').first();
    const moreLabel = (await more.textContent())?.trim() ?? '';
    const hiddenCount = Number(moreLabel.match(/\d+/)?.[0] ?? 0);
    await more.click();
    const dateDialog = fixture.page.getByRole('dialog', { name: /任务$/ });
    await dateDialog.waitFor({ state: 'visible' });
    const dateEvidence = await dateDialog.evaluate((element) => {
      const scroll = element.querySelector('[data-testid="task-manager-date-task-popup-scroll"]');
      return { itemCount: element.querySelectorAll('.task-manager-date-popup__item').length, scrollHeight: scroll?.scrollHeight, clientHeight: scroll?.clientHeight };
    });
    recordCheck('日历交互: 更多小框展示全部任务', hiddenCount > 0
      && dateEvidence.itemCount === hiddenCount + 2
      && dateEvidence.scrollHeight > dateEvidence.clientHeight, { moreLabel, hiddenCount, ...dateEvidence });
    await dateDialog.locator('.task-manager-date-popup__item').filter({ hasNotText: '推进阶段型项目任务' }).first().click();
    await waitForStableBox(fixture.page, '[data-testid="task-info-greenhouse-modal"]');
    recordCheck('日历交互: 更多任务打开详情', true, dateEvidence);
    await fixture.page.keyboard.press('Escape');
    await fixture.page.getByTestId('task-info-greenhouse-modal').waitFor({ state: 'hidden' });

    await switchView(fixture.page, views[4]);
    const ganttScroll = fixture.page.getByTestId('task-manager-gantt-scroll-container');
    const scrollEvidence = await ganttScroll.evaluate((element) => {
      element.scrollLeft = 240;
      element.scrollTop = 80;
      return { scrollLeft: element.scrollLeft, scrollTop: element.scrollTop, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth };
    });
    recordCheck('甘特交互: 双向滚动', scrollEvidence.scrollLeft > 0 && scrollEvidence.scrollTop > 0
      && scrollEvidence.scrollWidth > scrollEvidence.clientWidth, scrollEvidence);
    const beforeWidth = await fixture.page.getByTestId('task-gantt-header-label').evaluate((element) => element.getBoundingClientRect().width);
    const handleBox = await fixture.page.getByTestId('task-gantt-label-resize-handle').boundingBox();
    if (!handleBox) throw new Error('Missing Gantt resize handle');
    await fixture.page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await fixture.page.mouse.down();
    await fixture.page.mouse.move(handleBox.x + handleBox.width / 2 + 80, handleBox.y + handleBox.height / 2, { steps: 8 });
    await fixture.page.mouse.up();
    const afterWidth = await fixture.page.getByTestId('task-gantt-header-label').evaluate((element) => element.getBoundingClientRect().width);
    recordCheck('甘特交互: 左列拖拽调整宽度', Math.abs(afterWidth - beforeWidth - 80) <= 2, { beforeWidth, afterWidth });
    const rangeBefore = await fixture.page.getByTestId('task-gantt-content').getAttribute('data-range-start');
    await fixture.page.getByRole('button', { name: '后10天', exact: true }).click();
    const rangeAfter = await fixture.page.getByTestId('task-gantt-content').getAttribute('data-range-start');
    recordCheck('甘特交互: 范围按钮保留', rangeBefore !== rangeAfter, { rangeBefore, rangeAfter });
  } finally {
    await fixture.context.close();
  }
};

const captureStartupFirstPaint = async () => {
  const context = await browser.newContext({ viewport: viewports[0], javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/?lmVisualPage=paper`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const splash = page.locator('#lm-boot-splash');
    await splash.waitFor({ state: 'visible' });
    const evidence = await splash.evaluate((element) => {
      const title = element.querySelector('.lm-boot-splash__title');
      const dots = [...element.querySelectorAll('.lm-boot-splash__dots span')];
      const style = getComputedStyle(element);
      return {
        background: style.backgroundColor,
        titleColor: title ? getComputedStyle(title).color : null,
        titleFont: title ? getComputedStyle(title).fontFamily : null,
        dotColors: dots.map((dot) => getComputedStyle(dot).backgroundColor),
      };
    });
    const filename = 'task-manager-startup-first-paint.png';
    const screenshotPath = path.join(outputDir, filename);
    await page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
    captures.push({ title: '禁用 JavaScript 的启动首屏', filename, screenshotPath, inspection: evidence });
    recordCheck('启动首屏: 暖白无闪绿', evidence.background === 'rgb(251, 249, 246)', evidence);
    recordCheck('启动首屏: 纸面文字与加载色', evidence.titleColor === 'rgb(27, 28, 26)'
      && evidence.dotColors.every((color) => color === 'rgb(42, 136, 81)'), evidence);
    recordCheck('启动首屏: 首页字体栈', evidence.titleFont.includes('Microsoft YaHei')
      && (evidence.titleFont.includes('Segoe UI') || evidence.titleFont.includes('OPPO Sans 4.0'))
      && !evidence.titleFont.includes('Nunito'), evidence.titleFont);
    await inspectPlatformFonts(page, '.lm-boot-splash__title', '启动首屏');
  } finally {
    await context.close();
  }
};

try {
  await mkdir(outputDir, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await captureStartupFirstPaint();

  for (const viewport of viewports) {
    const fixture = await createFixture(viewport);
    const size = `${viewport.width}x${viewport.height}`;
    try {
      await waitForStableBox(fixture.page, '[data-testid="task-manager-table-view"]');
      await inspectPlatformFonts(fixture.page, '.task-manager-table-row__title', `任务列表 ${size}`);
      for (const view of views) {
        await switchView(fixture.page, view);
        const scope = `${view.label} ${size}`;
        const inspection = await capture(fixture, `task-manager-${view.key}-${size}.png`, `任务管理${view.label}`, scope, viewport);
        assertView(inspection, view.key, scope, viewport);
        const viewGroups = fixture.page.locator(
          '.task-manager-toolbar__views, .task-manager-toolbar__today, .task-manager-toolbar__actions',
        );
        const toolbarRows = await viewGroups.evaluateAll((elements) => {
          const boxes = elements.map((element) => {
            const rect = element.getBoundingClientRect();
            return { top: rect.top, bottom: rect.bottom };
          }).sort((left, right) => left.top - right.top);
          return boxes.reduce((rows, current) => {
            const previous = rows.at(-1);
            if (previous && current.top < previous.bottom) {
              previous.bottom = Math.max(previous.bottom, current.bottom);
            } else {
              rows.push({ ...current });
            }
            return rows;
          }, []);
        });
        const expectedToolbarRows = viewport.width <= 1300 ? 2 : 1;
        recordCheck(`${scope}: ${expectedToolbarRows === 2 ? '两行' : '单行'}工具带`, toolbarRows.length === expectedToolbarRows, toolbarRows);
      }
    } finally {
      await fixture.context.close();
    }
  }

  const themeFixture = await createFixture(viewports[0]);
  try {
    await waitForStableBox(themeFixture.page, '[data-testid="task-manager-table-view"]');
    for (const theme of themes) {
      await themeFixture.page.getByRole('button', { name: '打开设置' }).click();
      await themeFixture.page.locator('#user-options-tab-display').click();
      await themeFixture.page.locator('.ant-select').filter({ has: themeFixture.page.locator('#theme') }).click();
      await themeFixture.page.locator('.ant-select-item-option').filter({ hasText: theme.label }).click();
      await themeFixture.page.getByRole('button', { name: '保存设置' }).click();
      await themeFixture.page.waitForFunction((key) => document.documentElement.getAttribute('data-theme') === key, theme.key);
      await themeFixture.page.locator('.ant-modal-wrap').waitFor({ state: 'detached' });
      const inspection = await capture(themeFixture, `task-manager-theme-${theme.key}.png`, `任务管理主题 ${theme.label}`, `主题 ${theme.key}`, viewports[0]);
      const createColor = await themeFixture.page.locator('.task-manager-toolbar__create').evaluate((element) => getComputedStyle(element).backgroundColor);
      recordCheck(`主题 ${theme.key}: accent 跟随`, normalizeColor(inspection.tokens.accent) === normalizeColor(theme.accent)
        && normalizeColor(createColor) === normalizeColor(theme.accent), { token: inspection.tokens.accent, createColor });
      recordCheck(`主题 ${theme.key}: 中性色不变`, inspection.tokens.background === '#FBF9F6'
        && inspection.tokens.surface === '#FFFFFF' && inspection.tokens.surfaceSubtle === '#F6F3EE'
        && inspection.tokens.text === '#1B1C1A' && inspection.tokens.textSecondary === 'rgba(27, 28, 26, 0.70)'
        && inspection.tokens.line === 'rgba(27, 28, 26, 0.10)', inspection.tokens);
    }
  } finally {
    await themeFixture.context.close();
  }

  await runInteractionChecks();

  for (const view of views) {
    const fixture = await createFixture(viewports[0], { empty: true });
    try {
      await waitForStableBox(fixture.page, '[data-testid="task-manager-table-view"]');
      await switchView(fixture.page, view);
      const empty = fixture.page.getByTestId(`task-manager-empty-state-${view.key}`);
      await empty.waitFor({ state: 'visible' });
      const inspection = await capture(fixture, `task-manager-empty-${view.key}.png`, `任务管理${view.label}空态`, `${view.label}空态`, viewports[0]);
      recordCheck(`${view.label}空态: 首页 3D 图标`, Boolean(inspection.emptyIconSource)
        && inspection.emptyIconSource === inspection.homeTaskIconSource, {
          emptyIconSource: inspection.emptyIconSource,
          homeTaskIconSource: inspection.homeTaskIconSource,
        });
      await empty.getByRole('button', { name: '新建任务', exact: true }).click();
      await waitForStableBox(fixture.page, '[data-testid="task-edit-greenhouse-modal"]');
      recordCheck(`${view.label}空态: 新建入口可点击`, true, 'task edit modal opened');
    } catch (error) {
      anomalies.push({ type: 'interaction', name: `${view.label}空态新建`, message: String(error) });
    } finally {
      await fixture.context.close();
    }
  }

  for (const stateCase of [
    { key: 'loading', title: '任务加载态', options: { loading: true }, testId: '.task-manager-loading-state' },
    { key: 'error', title: '任务错误态', options: { loadFailure: true }, testId: '[data-testid="task-manager-error-state"]' },
  ]) {
    const fixture = await createFixture(viewports[0], stateCase.options);
    try {
      await settlePage(fixture.page);
      const state = fixture.page.locator(stateCase.testId);
      const inspection = await inspectPage(fixture.page);
      const filename = `task-manager-state-${stateCase.key}.png`;
      const screenshotPath = path.join(outputDir, filename);
      await fixture.page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
      captures.push({ title: stateCase.title, filename, screenshotPath, inspection });
      const evidence = await state.evaluate((element) => ({
        material: element.getAttribute('data-material') ?? (getComputedStyle(element).backgroundColor === 'rgb(255, 255, 255)' ? 'paper' : null),
        iconSource: element.querySelector('img')?.getAttribute('src') ?? null,
        fontFamily: getComputedStyle(element).fontFamily,
        text: element.textContent,
      }));
      recordCheck(`${stateCase.title}: 纸面材质与字体`, evidence.material === 'paper'
        && evidence.fontFamily.includes('Segoe UI') && !evidence.fontFamily.includes('Nunito'), evidence);
      recordCheck(`${stateCase.title}: ${stateCase.key === 'loading' ? '纸面骨架' : '首页 3D 图标'}`, stateCase.key === 'loading'
        ? Boolean(await state.locator('.ant-skeleton').count())
        : Boolean(evidence.iconSource) && evidence.iconSource === inspection.homeTaskIconSource, evidence);
      recordCheck(`${stateCase.title}: 无任务管理温室素材请求`, !fixture.diagnostics.requests
        .some((url) => /figma-greenhouse[\\/]task-manager/i.test(url)), fixture.diagnostics.requests);
      recordBrowserDiagnostics(fixture, filename);
      if (stateCase.key === 'error') {
        const messageEvidence = await fixture.page.locator('.ant-message-error').evaluateAll((messages) => messages.map((message) => {
          const content = message.closest('.ant-message-notice-content');
          const icon = message.querySelector('.anticon');
          return {
            text: message.textContent?.trim() ?? '',
            background: content ? getComputedStyle(content).backgroundColor : null,
            color: getComputedStyle(message).color,
            iconColor: icon ? getComputedStyle(icon).color : null,
            fonts: [message, ...message.querySelectorAll('*')].map((element) => getComputedStyle(element).fontFamily),
          };
        }));
        recordCheck('任务错误态: 错误提示使用纸面危险色', messageEvidence.length > 0
          && messageEvidence.every((message) => message.background === 'rgba(181, 71, 54, 0.08)'
            && message.color === 'rgb(181, 71, 54)' && message.iconColor === 'rgb(181, 71, 54)'), messageEvidence);
        recordCheck('任务错误态: 错误提示后代纸面字体', messageEvidence.length > 0
          && messageEvidence.every((message) => message.fonts.every((font) => font.includes('Segoe UI')
            && !font.includes('Nunito'))), messageEvidence.map((message) => [...new Set(message.fonts)]));
        await inspectPlatformFonts(fixture.page, '.ant-message-error', '任务错误提示');
        await fixture.page.evaluate(() => {
          const capture = { seen: false, text: null, resolve: null };
          const finish = () => {
            if (window.__taskPaperLoadingObservation !== capture) return;
            window.__taskPaperLoadingObservation = null;
            const result = { seen: capture.seen, text: capture.text };
            window.__taskPaperLoadingResult = result;
            capture.resolve?.(result);
          };
          capture.resolve = finish;
          const inspect = () => {
            const element = document.querySelector('.task-manager-loading-state');
            if (!element) return;
            capture.seen = true;
            capture.text = element.textContent?.trim() ?? '';
            finish();
          };
          const observer = new MutationObserver(inspect);
          observer.observe(document.body, { childList: true, subtree: true });
          inspect();
          window.__taskPaperLoadingObservation = capture;
          window.__taskPaperLoadingObserver = observer;
          window.setTimeout(finish, 5_000);
        });
        await state.getByRole('button', { name: '重新加载' }).click();
        const loadingEvidence = await fixture.page.evaluate(() => {
          const observation = window.__taskPaperLoadingObservation;
          return observation
            ? new Promise((resolve) => { observation.resolve = resolve; })
            : (window.__taskPaperLoadingResult ?? { seen: false, text: null });
        });
        await fixture.page.evaluate(() => {
          window.__taskPaperLoadingObserver?.disconnect();
          window.__taskPaperLoadingObserver = null;
          window.__taskPaperLoadingResult = null;
        });
        await state.waitFor({ state: 'hidden', timeout: 30_000 }).catch(async (error) => {
          const retryDiagnostic = await fixture.page.evaluate(() => ({
            readTrace: window.__taskPaperDbReadTrace ?? [],
            failureConsumed: window.__taskPaperLoadFailureConsumed === true,
            loadingVisible: Boolean(document.querySelector('.task-manager-loading-state')),
            errorText: document.querySelector('[data-testid="task-manager-error-state"]')?.textContent ?? null,
            rows: document.querySelectorAll('[data-testid="task-manager-table-row"]').length,
          }));
          throw new Error(`${String(error)}\n重试诊断: ${JSON.stringify(retryDiagnostic)}`);
        });
        const recoveredRow = fixture.page.getByTestId('task-manager-table-row').first();
        await recoveredRow.waitFor({ state: 'visible', timeout: 30_000 });
        const recoveryEvidence = {
          loadingEvidence,
          failureConsumed: await fixture.page.evaluate(() => window.__taskPaperLoadFailureConsumed === true),
          loadingObserved: loadingEvidence.seen,
          errorHidden: !(await state.isVisible()),
          recoveredRows: await fixture.page.getByTestId('task-manager-table-row').count(),
          firstRowTitle: await recoveredRow.locator('.task-manager-table-row__title').textContent(),
        };
        recordCheck('任务错误态: 重试加载并恢复列表', recoveryEvidence.loadingObserved
          && recoveryEvidence.failureConsumed
          && recoveryEvidence.errorHidden && recoveryEvidence.recoveredRows > 0
          && Boolean(recoveryEvidence.firstRowTitle?.trim()), recoveryEvidence);
      }
    } finally {
      await fixture.context.close();
    }
  }

  const overlayCases = [
    {
      key: 'create', title: '新建任务弹窗',
      prepare: async (page) => {
        await page.getByTestId('task-manager-top-band')
          .getByRole('button', { name: '新建任务', exact: true })
          .click();
        await waitForStableBox(page, '[data-testid="task-edit-greenhouse-modal"]');
      },
      selector: '[data-testid="task-edit-greenhouse-modal"]', surface: 'modal', radius: '16px', modal: true, fixedFooter: true,
    },
    {
      key: 'filter', title: '筛选浮层',
      prepare: async (page) => {
        await page.getByRole('button', { name: '筛选', exact: true }).click();
        await waitForStableBox(page, '.task-manager-paper-popover .ant-popover-container');
      },
      selector: '.task-manager-paper-popover .ant-popover-container', surface: 'popover', radius: '12px',
    },
    {
      key: 'tooltip', title: '编辑提示',
      prepare: async (page) => {
        await page.getByRole('button', { name: '编辑', exact: true }).first().hover();
        await waitForStableBox(page, '.ant-tooltip-container');
      },
      selector: '.ant-tooltip-container', surface: 'tooltip', radius: '6px',
    },
    {
      key: 'delete', title: '删除确认',
      prepare: async (page) => {
        await page.getByRole('button', { name: '删除', exact: true }).first().click();
        await waitForStableBox(page, '.ant-popconfirm');
      },
      selector: '.ant-popconfirm .ant-popover-container', surface: 'popconfirm', radius: '12px',
    },
    {
      key: 'detail', title: '任务详情',
      prepare: async (page) => {
        await page.locator('.task-manager-table-row__title')
          .filter({ hasNotText: '推进阶段型项目任务' })
          .first()
          .click();
        await waitForStableBox(page, '[data-testid="task-info-greenhouse-modal"]');
      },
      selector: '[data-testid="task-info-greenhouse-modal"]', surface: 'modal', radius: '16px', modal: true,
    },
    {
      key: 'edit', title: '编辑任务弹窗',
      prepare: async (page) => {
        await page.getByRole('button', { name: '编辑', exact: true }).first().click();
        await waitForStableBox(page, '[data-testid="task-edit-greenhouse-modal"]');
      },
      selector: '[data-testid="task-edit-greenhouse-modal"]', surface: 'modal', radius: '16px', modal: true, fixedFooter: true,
    },
    {
      key: 'progress-detail', title: '进度任务详情',
      prepare: async (page) => {
        await page.locator('.task-manager-table-row__title')
          .filter({ hasText: '推进阶段型项目任务' })
          .first()
          .click();
        await waitForStableBox(page, '[data-testid="progress-task-greenhouse-modal"]');
      },
      selector: '[data-testid="progress-task-greenhouse-modal"]', surface: 'modal', radius: '16px', modal: true,
    },
    {
      key: 'recycle-bin', title: '回收站弹窗',
      prepare: async (page) => {
        await page.getByRole('button', { name: '回收站', exact: true }).click();
        await waitForStableBox(page, '[data-testid="recycle-bin-greenhouse-modal"]');
      },
      selector: '[data-testid="recycle-bin-greenhouse-modal"]', surface: 'modal', radius: '16px', modal: true, fixedFooter: true,
    },
    {
      key: 'date-config', title: '日期配置弹窗',
      prepare: async (page) => {
        await page.getByTestId('task-manager-top-band')
          .getByRole('button', { name: '新建任务', exact: true })
          .click();
        await waitForStableBox(page, '[data-testid="task-edit-greenhouse-modal"]');
        await page.locator('.task-edit-greenhouse-form__date button')
          .filter({ has: page.locator('.anticon-calendar') })
          .click();
        await waitForStableBox(page, '[data-testid="task-date-config-greenhouse-modal"]');
      },
      selector: '[data-testid="task-date-config-greenhouse-modal"]', surface: 'modal', radius: '16px', modal: true, fixedFooter: true,
    },
  ];
  for (const overlayCase of overlayCases) {
    const fixture = await createFixture(viewports[0]);
    try {
      await waitForStableBox(fixture.page, '[data-testid="task-manager-table-view"]');
      await overlayCase.prepare(fixture.page);
      const inspection = await capture(fixture, `task-manager-overlay-${overlayCase.key}.png`, overlayCase.title, overlayCase.title, viewports[0]);
      assertPaperSurface(overlayCase.title, inspection.overlays[overlayCase.surface], overlayCase.radius);
      const surface = fixture.page.locator(overlayCase.selector).first();
      const surfaceStyle = await surface.evaluate((element) => {
        const computed = getComputedStyle(element);
        const isTextOrControl = (node) => node.matches('input, textarea, select')
          || (Boolean(node.textContent?.trim()) && !node.closest('svg'));
        const textAndControls = [element, ...element.querySelectorAll('*')].filter(isTextOrControl);
        return {
          backgroundColor: computed.backgroundColor,
          borderRadius: computed.borderRadius,
          backdropFilter: computed.backdropFilter,
          fontFamily: computed.fontFamily,
          descendantFonts: textAndControls.map((node) => getComputedStyle(node).fontFamily),
          nonPaperText: textAndControls
            .filter((node) => !getComputedStyle(node).fontFamily.includes('Segoe UI'))
            .map((node) => ({
              tag: node.tagName,
              className: node.getAttribute('class'),
              type: node.getAttribute('type'),
              text: node.textContent?.trim().slice(0, 80),
              fontFamily: getComputedStyle(node).fontFamily,
            })),
          nonTextFonts: [...element.querySelectorAll('*')]
            .filter((descendant) => !descendant.matches('input, textarea, select')
              && (!Boolean(descendant.textContent?.trim()) || descendant.closest('svg')))
            .map((descendant) => getComputedStyle(descendant).fontFamily),
        };
      });
      assertPaperSurface(overlayCase.title, surfaceStyle, overlayCase.radius);
      recordCheck(`${overlayCase.title}: Portal 后代纸面字体`, surfaceStyle.descendantFonts.length > 0
        && surfaceStyle.descendantFonts.every((font) => font.includes('Segoe UI')
          && !font.includes('Nunito')), {
        textAndControlFonts: [...new Set(surfaceStyle.descendantFonts)],
        nonPaperText: surfaceStyle.nonPaperText,
        nonTextFonts: [...new Set(surfaceStyle.nonTextFonts)],
      });
      if (overlayCase.key === 'tooltip') {
        await inspectPlatformFonts(fixture.page, '.ant-tooltip-container', '编辑提示 Portal');
      }
      recordCheck(`${overlayCase.title}: 温室装饰不可见`, await surface.locator(
        '.greenhouse-modal__texture, .greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, .greenhouse-modal__condensation-layer, .greenhouse-modal__vine',
      ).evaluateAll((elements) => elements.every((element) => getComputedStyle(element).display === 'none')), inspection.greenhouseLayerDisplays);
      if (overlayCase.modal) {
        if (overlayCase.key === 'create' || overlayCase.key === 'edit') {
          await fixture.page.setViewportSize({ width: 1220, height: 480 });
          await fixture.page.waitForFunction(() => {
            const body = document.querySelector('.greenhouse-modal__body');
            return Boolean(body && body.scrollHeight > body.clientHeight);
          }, null, { timeout: 5_000 });
        }
        const modalEvidence = await surface.evaluate((element) => {
          const body = element.querySelector('.greenhouse-modal__body');
          const footer = element.querySelector('.greenhouse-modal__footer');
          if (!body) return null;
          const shellRect = element.getBoundingClientRect();
          const bodyRect = body.getBoundingClientRect();
          body.scrollTop = Math.min(body.scrollHeight, 24);
          const footerRect = footer?.getBoundingClientRect();
          return {
            bodyClientHeight: body.clientHeight,
            bodyScrollHeight: body.scrollHeight,
            bodyScrollTop: body.scrollTop,
            bodyOverflowY: getComputedStyle(body).overflowY,
            bodyTop: bodyRect.top,
            bodyBottom: bodyRect.bottom,
            footerPresent: Boolean(footer),
            footerTop: footerRect?.top ?? null,
            footerBottom: footerRect?.bottom ?? null,
            shellBottom: shellRect.bottom,
            bodyBackdropFilter: getComputedStyle(body).backdropFilter,
            footerBackdropFilter: footer ? getComputedStyle(footer).backdropFilter : null,
          };
        });
        recordCheck(`${overlayCase.title}: 内容区内部滚动`, Boolean(modalEvidence)
          && ['auto', 'scroll'].includes(modalEvidence.bodyOverflowY)
          && modalEvidence.bodyBackdropFilter === 'none'
          && (!modalEvidence.footerPresent || modalEvidence.bodyBottom <= modalEvidence.footerTop + 1), modalEvidence);
        if (overlayCase.key === 'create' || overlayCase.key === 'edit') {
          recordCheck(`${overlayCase.title}: 受限高度真实滚动`, Boolean(modalEvidence)
            && modalEvidence.bodyScrollHeight > modalEvidence.bodyClientHeight
            && modalEvidence.bodyScrollTop > 0, modalEvidence);
        }
        if (overlayCase.fixedFooter) {
          recordCheck(`${overlayCase.title}: 固定底部`, Boolean(modalEvidence)
            && modalEvidence.footerPresent
            && Math.abs(modalEvidence.footerBottom - modalEvidence.shellBottom) <= 2
            && modalEvidence.footerTop >= modalEvidence.bodyBottom - 1
            && modalEvidence.footerBackdropFilter === 'none', modalEvidence);
        }
      }
      if (overlayCase.key === 'create' || overlayCase.key === 'edit') {
        const modal = fixture.page.getByTestId('task-edit-greenhouse-modal');
        const input = modal.getByPlaceholder('请输入任务名称');
        const dangerStyle = overlayCase.key === 'edit' ? await modal.locator('.task-edit-greenhouse-form__delete').evaluate((button) => {
          const computed = getComputedStyle(button);
          return { color: computed.color, fontFamily: computed.fontFamily };
        }) : null;
        if (overlayCase.key === 'create') {
          await modal.getByRole('button', { name: 'task-edit-submit', exact: true }).click();
          const validation = modal.getByText('请输入任务名称', { exact: true });
          await validation.waitFor({ state: 'visible' });
          recordCheck(`${overlayCase.title}: 表单校验保留`, true, await validation.textContent());
        } else {
          await input.fill('');
          await modal.getByRole('button', { name: 'task-edit-submit', exact: true }).click();
          const validation = modal.getByText('请输入任务名称', { exact: true });
          await validation.waitFor({ state: 'visible' });
          recordCheck(`${overlayCase.title}: 表单校验保留`, true, await validation.textContent());
        }
        await input.fill(overlayCase.key === 'create' ? '纸面 QA 新建任务' : '纸面 QA 编辑任务');
        await modal.getByRole('button', { name: 'task-edit-submit', exact: true }).click();
        await modal.waitFor({ state: 'hidden', timeout: 30_000 });
        const mutations = await fixture.page.evaluate(() => window.__taskPaperMutations);
        const expectedTitle = overlayCase.key === 'create' ? '纸面 QA 新建任务' : '纸面 QA 编辑任务';
        const mutationIds = overlayCase.key === 'create' ? mutations?.createdIds : mutations?.updatedIds;
        recordCheck(`${overlayCase.title}: 保存回调保留`, mutations?.writeCount > 0
          && new Set(mutationIds).size === 1 && mutations?.lastTask?.title === expectedTitle, mutations);
        if (overlayCase.key === 'edit') {
          recordCheck('编辑任务弹窗: 危险操作反馈保留', Boolean(dangerStyle)
            && dangerStyle.color === 'rgb(181, 71, 54)'
            && dangerStyle.fontFamily.includes('Segoe UI'), dangerStyle);
        }
      }
      if (overlayCase.key === 'delete') {
        const confirmation = fixture.page.locator('.ant-popover:visible')
          .filter({ hasText: '确定删除此任务吗？' });
        const confirmButton = confirmation.locator('button.ant-btn-dangerous');
        const confirmText = (await confirmButton.textContent())?.replace(/\s+/g, '');
        recordCheck('删除确认: 危险按钮文案保留', confirmText === '删除', confirmText);
        await confirmButton.click();
        await confirmation.waitFor({ state: 'hidden' });
        const mutations = await fixture.page.evaluate(() => window.__taskPaperMutations);
        recordCheck('删除确认: 确认回调保留', mutations?.update > 0
          && new Set(mutations?.updatedIds).size === 1 && Boolean(mutations?.lastTask?.deletedAt), mutations);
      }
      if (overlayCase.key === 'detail') {
        await fixture.page.getByTestId('task-info-greenhouse-modal')
          .getByRole('button', { name: '编辑任务', exact: true }).click();
        await waitForStableBox(fixture.page, '[data-testid="task-edit-greenhouse-modal"]');
        recordCheck('任务详情: 编辑入口保留', true, 'edit modal opened from detail');
      }
      if (overlayCase.key === 'recycle-bin') {
        const modal = fixture.page.getByTestId('recycle-bin-greenhouse-modal');
        await modal.getByTestId('recycle-bin-delete-paper-deleted-task').click();
        const confirmation = fixture.page.locator('.ant-popconfirm:visible')
          .filter({ hasText: '确定彻底删除吗？' });
        await confirmation.waitFor({ state: 'visible' });
        const confirmButton = confirmation.getByRole('button', { name: '确认彻底删除', exact: true });
        const dangerous = await confirmButton.evaluate((button) => button.classList.contains('ant-btn-dangerous'));
        recordCheck('回收站弹窗: 永久删除危险反馈保留', dangerous, { dangerous });
        await confirmButton.click();
        await modal.getByTestId('recycle-bin-delete-paper-deleted-task').waitFor({ state: 'hidden' });
        const mutations = await fixture.page.evaluate(() => window.__taskPaperMutations);
        recordCheck('回收站弹窗: 永久删除回调保留', mutations?.delete === 1, mutations);
      }
      if (overlayCase.key === 'date-config') {
        const nested = fixture.page.getByTestId('task-date-config-greenhouse-modal');
        const parent = fixture.page.getByTestId('task-edit-greenhouse-modal');
        recordCheck('日期配置弹窗: 嵌套层级保留', await nested.isVisible() && await parent.isVisible(), {
          nestedVisible: await nested.isVisible(),
          parentVisible: await parent.isVisible(),
        });
        const picker = nested.locator('.task-date-config-greenhouse .ant-picker input').first();
        await picker.fill('2026-06-22');
        await picker.press('Enter');
        await nested.getByRole('button', { name: 'task-date-config-save', exact: true }).click();
        await nested.waitFor({ state: 'hidden', timeout: 30_000 });
        const summary = await parent.locator('.task-edit-greenhouse-form__date').textContent();
        recordCheck('日期配置弹窗: 保存回填保留', summary?.includes('06-22'), summary);
      }
    } catch (error) {
      anomalies.push({ type: 'interaction', name: overlayCase.title, message: error instanceof Error ? error.stack || error.message : String(error) });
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
    expectedDiagnostics,
    platformFontEvidence,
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
