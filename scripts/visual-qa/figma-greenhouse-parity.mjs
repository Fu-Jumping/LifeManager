import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1].replace(/\/$/, '')
  : 'http://127.0.0.1:5173';
const exportsOnly = args.includes('--exports-only');
const skipExports = args.includes('--skip-exports');
const checkExportOnly = args.includes('--check-export');
const targetIndex = args.indexOf('--target');
const requestedTarget = targetIndex >= 0 && args[targetIndex + 1] ? args[targetIndex + 1] : null;

const outputDir = path.resolve('artifacts/visual-qa/figma-greenhouse');
const viewports = [
  { width: 1920, height: 1080 },
  { width: 2048, height: 1216 },
  { width: 1180, height: 860 },
];
const projectCompanionHabitIntermediateViewport = { width: 1407, height: 860 };

const pageTargets = [
  { key: 'daily-summary', query: 'lmVisualPage=daily-summary', testId: 'daily-summary-garden' },
  { key: 'calendar', query: 'lmVisualPage=calendar', testId: 'calendar-paper-scene', usesSharedGreenhouse: false },
  { key: 'task-manager', query: 'lmVisualPage=task-manager', testId: 'task-manager-figma-scene' },
  { key: 'project-companion-progress', query: 'lmVisualPage=project-companion-progress', testId: 'project-companion-progress-view' },
  { key: 'project-companion-habits', query: 'lmVisualPage=project-companion-habits', testId: 'habit-tracker-figma-scene' },
  { key: 'project-companion-countdowns', query: 'lmVisualPage=project-companion-countdowns', testId: 'countdown-timer-figma-scene' },
  { key: 'statistics', query: 'lmVisualPage=statistics', testId: 'statistics-figma-scene' },
  { key: 'health-sleep', query: 'lmVisualPage=health-sleep', testId: 'health-record-figma-scene' },
  { key: 'health-diet', query: 'lmVisualPage=health-diet', testId: 'health-record-figma-scene' },
  { key: 'focus', query: 'lmVisualPage=focus', testId: 'focus-greenhouse-scene' },
  { key: 'notes', query: 'lmVisualPage=notes', testId: 'notes-figma-scene' },
  { key: 'journals', query: 'lmVisualPage=journals', testId: 'notes-figma-scene' },
];

const focusZoomEquivalentTargets = [
  {
    key: 'focus-zoom90-equivalent',
    query: 'lmVisualPage=focus',
    testId: 'focus-greenhouse-scene',
    viewport: { width: 2133, height: 1200 },
  },
];

const metadata = [];

const gotoPreview = async (page, query) => {
  await page.goto(`${baseUrl}/?${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => undefined);
};

const collectAppShellChecks = async (page) => page.evaluate(async () => {
  const rectFor = (node) => {
    const rect = node?.getBoundingClientRect();
    return rect
      ? {
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      : null;
  };
  const parseRgb = (value) => {
    const match = String(value ?? '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  };
  const rgbToHex = (rgb) => rgb
    ? `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`
    : '';
  const hexToRgb = (value) => {
    const match = String(value ?? '').trim().match(/^#?([0-9a-f]{6})$/i);
    if (!match) return null;
    const hex = match[1];
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  };
  const distance = (a, b) => {
    if (!a || !b) return null;
    return Math.max(...a.map((channel, index) => Math.abs(channel - b[index])));
  };
  const averageImageWindow = async (imageUrl, cx, cy, size) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = imageUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);

    const half = Math.round(size / 2);
    const x = Math.max(0, Math.round(cx - half));
    const y = Math.max(0, Math.round(cy - half));
    const width = Math.min(size, image.naturalWidth - x);
    const height = Math.min(size, image.naturalHeight - y);
    const data = context.getImageData(x, y, width, height).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let index = 0; index < data.length; index += 4) {
      r += data[index];
      g += data[index + 1];
      b += data[index + 2];
      count += 1;
    }

    return [
      Math.round(r / count),
      Math.round(g / count),
      Math.round(b / count),
    ];
  };

  const shell = document.querySelector('[data-testid="lm-app-shell"]');
  const chrome = document.querySelector('[data-testid="lm-app-chrome"]');
  const sidebar = document.querySelector('[data-testid="lm-app-sidebar"]');
  const titlebar = document.querySelector('[data-testid="lm-shell-titlebar"]');
  const surface = document.querySelector('[data-testid="lm-content-surface"]');
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  const sharedBackground = document.querySelector('[data-testid="lm-shared-greenhouse-background"]');
  const shellStyle = shell ? window.getComputedStyle(shell) : null;
  const sidebarStyle = sidebar ? window.getComputedStyle(sidebar) : null;
  const titlebarStyle = titlebar ? window.getComputedStyle(titlebar) : null;
  const surfaceStyle = surface ? window.getComputedStyle(surface) : null;
  const surfaceTopBoundaryStyle = surface ? window.getComputedStyle(surface, '::before') : null;
  const surfaceLeftBoundaryStyle = surface ? window.getComputedStyle(surface, '::after') : null;
  const viewportStyle = viewport ? window.getComputedStyle(viewport) : null;
  const chromeBefore = shell ? window.getComputedStyle(shell, '::before') : null;
  const backgroundImage = sharedBackground ? window.getComputedStyle(sharedBackground).backgroundImage : '';
  const imageUrl = backgroundImage.match(/url\(["']?(.+?)["']?\)/)?.[1] ?? '';
  const scaleX = 3840 / 1920;
  const scaleY = 2160 / 1080;
  const sampleSize = 240;
  const samplePoints = {
    titleLeft: { cssVar: '--lm-shell-sample-title-left', x: 260, y: 24 },
    titleMid: { cssVar: '--lm-shell-sample-title-mid', x: 1090, y: 24 },
    sideTop: { cssVar: '--lm-shell-sample-side-top', x: 130, y: 24 },
    sideUpper: { cssVar: '--lm-shell-sample-side-upper', x: 130, y: 324 },
    sideMid: { cssVar: '--lm-shell-sample-side-mid', x: 130, y: 626 },
    sideLow: { cssVar: '--lm-shell-sample-side-low', x: 130, y: 886 },
    sideBottom: { cssVar: '--lm-shell-sample-side-bottom', x: 130, y: 1056 },
    contentTopLeft: { cssVar: '--lm-shell-sample-content-top-left', x: 260, y: 48 },
  };
  const imageSamples = {};
  const cssSamples = {};
  if (imageUrl && shellStyle) {
    await Promise.all(Object.entries(samplePoints).map(async ([key, point]) => {
      const imageRgb = await averageImageWindow(imageUrl, point.x * scaleX, point.y * scaleY, sampleSize);
      const cssRgb = hexToRgb(shellStyle.getPropertyValue(point.cssVar));
      imageSamples[key] = {
        rgb: imageRgb,
        hex: rgbToHex(imageRgb),
        imageX: Math.round(point.x * scaleX),
        imageY: Math.round(point.y * scaleY),
      };
      cssSamples[key] = {
        rgb: cssRgb,
        hex: rgbToHex(cssRgb),
        distance: distance(imageRgb, cssRgb),
      };
    }));
  }

  return {
    hasShell: Boolean(shell),
    shellClassName: shell?.className ?? '',
    hasChrome: Boolean(chrome),
    hasSidebar: Boolean(sidebar),
    hasTitlebar: Boolean(titlebar),
    hasSurface: Boolean(surface),
    hasSharedGreenhouseBackground: Boolean(sharedBackground),
    sharedBackgroundAsset: sharedBackground?.getAttribute('data-background-asset') ?? null,
    sharedBackgroundImage: backgroundImage,
    shellBox: rectFor(shell),
    sidebarBox: rectFor(sidebar),
    titlebarBox: rectFor(titlebar),
    surfaceBox: rectFor(surface),
    sidebarBackground: sidebarStyle?.backgroundColor ?? '',
    titlebarBackground: titlebarStyle?.backgroundColor ?? '',
    chromeBackgroundImage: chromeBefore?.backgroundImage ?? '',
    chromeBackdropFilter: chromeBefore?.backdropFilter || chromeBefore?.webkitBackdropFilter || '',
    contentBorderTop: surfaceStyle?.borderTopWidth ?? '',
    contentBorderLeft: surfaceStyle?.borderLeftWidth ?? '',
    contentTopBoundaryHeight: surfaceTopBoundaryStyle?.height ?? '',
    contentTopBoundaryLeft: surfaceTopBoundaryStyle?.left ?? '',
    contentLeftBoundaryWidth: surfaceLeftBoundaryStyle?.width ?? '',
    contentLeftBoundaryTop: surfaceLeftBoundaryStyle?.top ?? '',
    contentRadius: surfaceStyle?.borderTopLeftRadius ?? '',
    viewportOverflowY: viewportStyle?.overflowY ?? '',
    sampleSize,
    imageSamples,
    cssSamples,
  };
});

const assertAppShellChecks = (checks, viewport, expectsSharedGreenhouse = true) => {
  const failures = [];
  if (!checks.hasShell) failures.push('missing app shell');
  if (!checks.hasChrome) failures.push('missing app chrome');
  if (!checks.hasSidebar || !checks.hasTitlebar) failures.push('sidebar/titlebar are not both present');
  if (!checks.hasSurface) failures.push('missing content surface');
  if (!String(checks.shellClassName ?? '').includes('lm-app-shell--ambient-chrome')) {
    failures.push(`app shell is not using ambient chrome: ${checks.shellClassName}`);
  }
  if (expectsSharedGreenhouse && checks.sharedBackgroundAsset !== 'daily-summary-garden/garden-ground.png') {
    failures.push(`shared greenhouse background asset changed: ${checks.sharedBackgroundAsset}`);
  }
  if (expectsSharedGreenhouse && !String(checks.sharedBackgroundImage ?? '').includes('garden-ground')) {
    failures.push(`shared greenhouse background image is not garden-ground: ${checks.sharedBackgroundImage}`);
  }
  if (checks.sidebarBackground !== 'rgba(0, 0, 0, 0)' || checks.titlebarBackground !== 'rgba(0, 0, 0, 0)') {
    failures.push(`sidebar/titlebar must not paint separate backgrounds: sidebar=${checks.sidebarBackground}, titlebar=${checks.titlebarBackground}`);
  }
  if (!String(checks.chromeBackgroundImage ?? '').includes('linear-gradient')) {
    failures.push(`single chrome background is missing gradient material: ${checks.chromeBackgroundImage}`);
  }
  if (checks.chromeBackdropFilter && checks.chromeBackdropFilter !== 'none') {
    failures.push(`ambient chrome must not rely on desktop transparency blur: ${checks.chromeBackdropFilter}`);
  }
  const radius = Number.parseFloat(checks.contentRadius);
  const hasBorderBoundary = checks.contentBorderTop === '1px' && checks.contentBorderLeft === '1px';
  const hasSegmentedBoundary = checks.contentTopBoundaryHeight === '1px'
    && checks.contentLeftBoundaryWidth === '1px'
    && Math.abs((Number.parseFloat(checks.contentTopBoundaryLeft) || 0) - radius) <= 1
    && Math.abs((Number.parseFloat(checks.contentLeftBoundaryTop) || 0) - radius) <= 1;
  if (!hasBorderBoundary && !hasSegmentedBoundary) {
    failures.push(
      `content surface boundary changed: borderTop=${checks.contentBorderTop}, borderLeft=${checks.contentBorderLeft}, topLine=${checks.contentTopBoundaryHeight}/${checks.contentTopBoundaryLeft}, leftLine=${checks.contentLeftBoundaryWidth}/${checks.contentLeftBoundaryTop}`,
    );
  }
  if (radius < 12) {
    failures.push(`content surface top-left radius is too small: ${checks.contentRadius}`);
  }
  if (checks.sidebarBox && checks.titlebarBox && Math.abs(checks.sidebarBox.top - checks.titlebarBox.top) > 1) {
    failures.push(`sidebar and titlebar do not start on the same top edge: sidebar=${checks.sidebarBox.top}, titlebar=${checks.titlebarBox.top}`);
  }
  if (checks.surfaceBox && checks.titlebarBox && Math.abs(checks.surfaceBox.top - checks.titlebarBox.bottom) > 1) {
    failures.push(`content surface is not attached under titlebar: surface=${checks.surfaceBox.top}, titlebar=${checks.titlebarBox.bottom}`);
  }
  if (checks.surfaceBox && viewport && checks.surfaceBox.right !== viewport.width) {
    failures.push(`content surface must attach to window right edge: right=${checks.surfaceBox.right}, viewport=${viewport.width}`);
  }
  if (checks.surfaceBox && viewport && checks.surfaceBox.bottom !== viewport.height) {
    failures.push(`content surface must attach to window bottom edge: bottom=${checks.surfaceBox.bottom}, viewport=${viewport.height}`);
  }
  const sampleFailures = Object.entries(checks.cssSamples ?? {})
    .filter(([, sample]) => !Number.isFinite(sample.distance) || sample.distance > 2)
    .map(([key, sample]) => `${key}: css=${sample.hex}, sampled=${checks.imageSamples?.[key]?.hex}, delta=${sample.distance}`);
  if (sampleFailures.length > 0) {
    failures.push(`ambient chrome samples must be computed from garden-ground edge averages: ${sampleFailures.join('; ')}`);
  }

  if (failures.length > 0) {
    throw new Error(`App shell visual QA failed at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const collectFocusChecks = async (page) => {
  const baseChecks = await page.evaluate(() => {
    const scene = document.querySelector('[data-testid="focus-greenhouse-scene"]');
    const sceneContent = document.querySelector('.focus-greenhouse-scene__content');
    const sharedBackground = document.querySelector('[data-testid="lm-shared-greenhouse-background"]');
    const left = document.querySelector('[data-testid="focus-goal-card"]');
    const right = document.querySelector('[data-testid="focus-main-card"]');
    const goalShell = document.querySelector('.focus-goal-card__shell');
    const sidePanel = document.querySelector('.focus-main-card__side-panel');
    const controls = document.querySelector('.focus-control-buttons');
    const controlButton = document.querySelector('.focus-control-buttons__button');
    const legacyDock = document.querySelector('[data-testid="focus-control-dock"]');
    const ring = document.querySelector('[data-testid="focus-timer-ring"]');
    const progress = document.querySelector('[data-testid="focus-progress-ring"]');
    const modeButton = document.querySelector('.focus-main-card__mode-pill');
    const sideToggle = document.querySelector('.focus-main-card__side-toggle');
    const displayTool = document.querySelector('[data-focus-settings-panel="display"]');
    const tip = document.body.innerText.includes('小贴士');
    const fakePlantState = /Lv\.2|经验值|120\/200/.test(document.body.innerText);
    const leftBox = left?.getBoundingClientRect();
    const rightBox = right?.getBoundingClientRect();
    const sceneBox = scene?.getBoundingClientRect();
    const sidePanelBox = sidePanel?.getBoundingClientRect();
    const controlsBox = controls?.getBoundingClientRect();
    const ringBox = ring?.getBoundingClientRect();
    const rightStyle = right ? window.getComputedStyle(right) : null;
    const rightBeforeStyle = right ? window.getComputedStyle(right, '::before') : null;
    const rightAfterStyle = right ? window.getComputedStyle(right, '::after') : null;
    const goalShellStyle = goalShell ? window.getComputedStyle(goalShell) : null;
    const sidePanelStyle = sidePanel ? window.getComputedStyle(sidePanel) : null;
    const controlButtonAfterStyle = controlButton ? window.getComputedStyle(controlButton, '::after') : null;
    const sceneStyle = scene ? window.getComputedStyle(scene) : null;
    const sceneContentStyle = sceneContent ? window.getComputedStyle(sceneContent) : null;
    const sharedBackgroundStyle = sharedBackground ? window.getComputedStyle(sharedBackground) : null;
    const parsePx = (value) => {
      const parsed = Number.parseFloat(value ?? '');
      return Number.isFinite(parsed) ? parsed : null;
    };
    const topToolButtons = [...document.querySelectorAll('.focus-main-card__tools .focus-main-card__tool-button')];
    const topToolButtonBoxes = topToolButtons.map((button) => {
      const box = button.getBoundingClientRect();
      return { width: Math.round(box.width), height: Math.round(box.height) };
    });
    const rightBackgroundImage = rightStyle?.backgroundImage ?? '';
    const bottomDelta = leftBox && rightBox ? Math.abs(leftBox.bottom - rightBox.bottom) : null;
    const sidePanelContained = Boolean(
      sidePanelBox
      && rightBox
      && sidePanelBox.left >= rightBox.left
      && sidePanelBox.right <= rightBox.right
      && sidePanelBox.top >= rightBox.top
      && sidePanelBox.bottom <= rightBox.bottom - 16,
    );
    return {
      hasScene: Boolean(scene),
      sceneBackgroundSource: scene?.getAttribute('data-background-source') ?? null,
      sceneBackgroundAsset: scene?.getAttribute('data-background-asset') ?? null,
      sceneFigmaBackgroundAsset: scene?.getAttribute('data-figma-background-asset') ?? null,
      sceneBackgroundImage: sceneStyle?.backgroundImage ?? '',
      hasSharedGreenhouseBackground: Boolean(sharedBackground),
      sharedGreenhouseBackgroundAsset: sharedBackground?.getAttribute('data-background-asset') ?? null,
      sharedGreenhouseBackgroundImage: sharedBackgroundStyle?.backgroundImage ?? '',
      computedStoneOffset: parsePx(sceneContentStyle?.paddingBottom)
        ?? parsePx(sceneContentStyle?.getPropertyValue('--focus-scene-stone-top-offset'))
        ?? parsePx(sceneStyle?.getPropertyValue('--greenhouse-stone-top-offset')),
      hasLeftCard: Boolean(left),
      hasRightCard: Boolean(right),
      hasSharedControls: Boolean(controls),
      hasLegacyControlDock: Boolean(legacyDock),
      sharedControlButtonCount: controls?.querySelectorAll('.focus-control-buttons__button').length ?? 0,
      hasTimerRing: Boolean(ring),
      hasTipText: tip,
      hasFakePlantState: fakePlantState,
      leftTop: leftBox ? Math.round(leftBox.top) : null,
      rightTop: rightBox ? Math.round(rightBox.top) : null,
      leftBottom: leftBox ? Math.round(leftBox.bottom) : null,
      rightBottom: rightBox ? Math.round(rightBox.bottom) : null,
      leftHeight: leftBox ? Math.round(leftBox.height) : null,
      rightHeight: rightBox ? Math.round(rightBox.height) : null,
      sceneTop: sceneBox ? Math.round(sceneBox.top) : null,
      sceneLeft: sceneBox ? Math.round(sceneBox.left) : null,
      sceneRight: sceneBox ? Math.round(sceneBox.right) : null,
      rightLeft: rightBox ? Math.round(rightBox.left) : null,
      rightRight: rightBox ? Math.round(rightBox.right) : null,
      mainCardBottomDelta: bottomDelta === null ? null : Math.round(bottomDelta),
      rightBorderRadius: rightStyle ? Math.round(Number.parseFloat(rightStyle.borderTopLeftRadius || '0')) : null,
      rightBackgroundAsset: right?.getAttribute('data-focus-background-asset') ?? null,
      rightBackgroundUsesFocusTimerImage: rightBackgroundImage.includes('focustimerbackground'),
      sidePanelContained,
      sidePanelBottomGap: sidePanelBox && rightBox ? Math.round(rightBox.bottom - sidePanelBox.bottom) : null,
      idleProgressValue: progress?.getAttribute('data-progress-value') ?? null,
      controlsBelowRing: controlsBox && ringBox ? controlsBox.top > ringBox.top + ringBox.height * 0.62 : false,
      rightCardBeforeBackdropFilter: rightBeforeStyle?.backdropFilter || rightBeforeStyle?.webkitBackdropFilter || '',
      rightCardBackgroundImage: rightStyle?.backgroundImage ?? '',
      rightCardBeforeBackgroundImage: rightBeforeStyle?.backgroundImage ?? '',
      rightCardAfterAnimationName: rightAfterStyle?.animationName ?? '',
      rightCardAfterBackgroundImage: rightAfterStyle?.backgroundImage ?? '',
      leftShellBackdropFilter: goalShellStyle?.backdropFilter || goalShellStyle?.webkitBackdropFilter || '',
      leftShellBackgroundImage: goalShellStyle?.backgroundImage ?? '',
      sidePanelBackdropFilter: sidePanelStyle?.backdropFilter || sidePanelStyle?.webkitBackdropFilter || '',
      sidePanelBackgroundImage: sidePanelStyle?.backgroundImage ?? '',
      controlButtonRippleBackground: controlButtonAfterStyle?.backgroundImage ?? '',
      topToolButtonCount: topToolButtons.length,
      topToolButtonBoxes,
      displayToolHasFigmaShell: displayTool?.classList.contains('focus-main-card__tool-button--figma-shell') ?? null,
      displayToolImageCount: displayTool?.querySelectorAll('img').length ?? null,
      displayToolSvgCount: displayTool?.querySelectorAll('svg').length ?? null,
      modePillImageCount: modeButton?.querySelectorAll('img').length ?? null,
      modePillArrowCount: modeButton?.querySelectorAll('.focus-mode-pill__arrow').length ?? null,
      modePillArrowTag: modeButton?.querySelector('.focus-mode-pill__arrow')?.tagName.toLowerCase() ?? null,
      sideToggleExists: Boolean(sideToggle),
      sideToggleExpanded: sideToggle?.getAttribute('aria-expanded') ?? null,
      sidePanelAriaHidden: sidePanel?.getAttribute('aria-hidden') ?? null,
    };
  });

  const motionChecks = await page.evaluate(async () => {
    const tabs = document.querySelector('.focus-goal-card__tabs');
    const habitTab = [...document.querySelectorAll('.focus-goal-card__tab')]
      .find((button) => button.textContent?.includes('习惯打卡'));
    const modeButton = document.querySelector('.focus-main-card__mode-pill');

    const tabBefore = tabs ? window.getComputedStyle(tabs, '::before') : null;
    const initialTabTransition = tabBefore
      ? `${tabBefore.transitionProperty} ${tabBefore.transitionDuration}`
      : '';

    if (habitTab instanceof HTMLElement) {
      habitTab.click();
      await new Promise((resolve) => window.setTimeout(resolve, 300));
    }

    const activeTab = tabs?.getAttribute('data-active-tab') ?? null;
    const panel = document.querySelector('.focus-goal-card__tab-panel');
    const panelStyle = panel ? window.getComputedStyle(panel) : null;
    const tabTransform = tabs ? window.getComputedStyle(tabs, '::before').transform : '';

    if (modeButton instanceof HTMLElement) {
      modeButton.click();
      await new Promise((resolve) => window.setTimeout(resolve, 40));
    }

    const menu = document.querySelector('.focus-mode-pill__menu');
    const openedArrow = document.querySelector('.focus-main-card__mode-pill .focus-mode-pill__arrow');
    const openedArrowTransform = openedArrow ? window.getComputedStyle(openedArrow).transform : '';
    const openState = menu?.getAttribute('data-state') ?? null;
    const openAnimationName = menu ? window.getComputedStyle(menu).animationName : '';

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 40));

    const closingMenu = document.querySelector('.focus-mode-pill__menu');
    const closingAnimationName = closingMenu ? window.getComputedStyle(closingMenu).animationName : '';

    return {
      tabBeforeTransition: initialTabTransition,
      tabActiveAfterClick: activeTab,
      tabIndicatorTransform: tabTransform,
      panelAnimationName: panelStyle?.animationName ?? '',
      modeMenuOpenState: openState,
      modeMenuOpenAnimationName: openAnimationName,
      modeArrowOpenTransform: openedArrowTransform,
      modeMenuClosingState: closingMenu?.getAttribute('data-state') ?? null,
      modeMenuClosingAnimationName: closingAnimationName,
    };
  });

  const settingsAnchorChecks = await page.evaluate(async () => {
    const trigger = document.querySelector('[data-focus-settings-panel="display"]');
    if (!(trigger instanceof HTMLElement)) return { hasPopover: false };

    trigger.click();
    await new Promise((resolve) => window.setTimeout(resolve, 80));

    const popover = document.querySelector('[data-testid="focus-settings-popover"]');
    const triggerBox = trigger.getBoundingClientRect();
    const popoverBox = popover?.getBoundingClientRect();
    const result = {
      hasPopover: Boolean(popover),
      activePanel: popover?.getAttribute('data-active-panel') ?? null,
      popoverTopDelta: popoverBox ? Math.round(popoverBox.top - triggerBox.bottom) : null,
      popoverHorizontalDelta: popoverBox ? Math.round(Math.abs(popoverBox.left - triggerBox.left)) : null,
      popoverInsideViewport: popoverBox
        ? popoverBox.left >= 0
          && popoverBox.right <= window.innerWidth
          && popoverBox.top >= 0
          && popoverBox.bottom <= window.innerHeight
        : false,
    };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 220));
    return result;
  });

  const collapseChecks = await page.evaluate(async () => {
    const right = document.querySelector('[data-testid="focus-main-card"]');
    const sidePanel = document.querySelector('[data-testid="focus-main-card-side-panel"]');
    const sideToggle = document.querySelector('.focus-main-card__side-toggle');
    const timerStage = document.querySelector('.focus-main-card__timer-stage');
    if (!(sideToggle instanceof HTMLElement)) return { canCollapse: false };

    sideToggle.click();
    await new Promise((resolve) => window.setTimeout(resolve, 500));

    const rightBox = right?.getBoundingClientRect();
    const timerStageBox = timerStage?.getBoundingClientRect();
    const sceneBox = document.querySelector('[data-testid="focus-greenhouse-scene"]')?.getBoundingClientRect();
    const collapsed = {
      canCollapse: true,
      mainState: right?.getAttribute('data-side-panel-state') ?? null,
      toggleExpanded: sideToggle.getAttribute('aria-expanded'),
      sidePanelHidden: sidePanel?.getAttribute('aria-hidden') ?? null,
      mainLeft: rightBox ? Math.round(rightBox.left) : null,
      mainRight: rightBox ? Math.round(rightBox.right) : null,
      sceneLeft: sceneBox ? Math.round(sceneBox.left) : null,
      sceneRight: sceneBox ? Math.round(sceneBox.right) : null,
      timerStageWidth: timerStageBox ? Math.round(timerStageBox.width) : null,
      timerStageHeight: timerStageBox ? Math.round(timerStageBox.height) : null,
      timerStageStillVisible: Boolean(
        timerStageBox
        && rightBox
        && timerStageBox.width > 560
        && timerStageBox.height > 320,
      ),
    };

    sideToggle.click();
    await new Promise((resolve) => window.setTimeout(resolve, 500));

    return {
      ...collapsed,
      restoredState: right?.getAttribute('data-side-panel-state') ?? null,
      restoredToggleExpanded: sideToggle.getAttribute('aria-expanded'),
      restoredSidePanelHidden: sidePanel?.getAttribute('aria-hidden') ?? null,
    };
  });

  return {
    ...baseChecks,
    motionChecks,
    settingsAnchorChecks,
    collapseChecks,
  };
};

const assertFocusChecks = (checks, viewport) => {
  const failures = [];
  if (!checks.hasScene) failures.push('missing focus scene');
  if (!checks.hasSharedGreenhouseBackground) failures.push('missing App shared greenhouse background for focus');
  if (checks.sharedGreenhouseBackgroundAsset !== 'daily-summary-garden/garden-ground.png') {
    failures.push(`focus shared background asset is ${checks.sharedGreenhouseBackgroundAsset}`);
  }
  if (!String(checks.sharedGreenhouseBackgroundImage ?? '').includes('garden-ground')) {
    failures.push(`focus shared background image is not garden-ground: ${checks.sharedGreenhouseBackgroundImage}`);
  }
  if (checks.sceneBackgroundSource !== 'app-shared-greenhouse') {
    failures.push(`focus scene background source is ${checks.sceneBackgroundSource}`);
  }
  if (checks.sceneBackgroundAsset !== 'daily-summary-garden/garden-ground.png') {
    failures.push(`focus scene background asset is ${checks.sceneBackgroundAsset}`);
  }
  if (checks.sceneFigmaBackgroundAsset) {
    failures.push(`focus scene still declares legacy figma background asset: ${checks.sceneFigmaBackgroundAsset}`);
  }
  if (String(checks.sceneBackgroundImage ?? '').includes('mpnkv0zt-gvfap97')) {
    failures.push(`focus scene still paints the legacy page background: ${checks.sceneBackgroundImage}`);
  }
  if (!checks.hasLeftCard) failures.push('missing left card');
  if (!checks.hasRightCard) failures.push('missing right card');
  if (!checks.hasSharedControls) failures.push('missing shared focus controls');
  if (checks.hasLegacyControlDock) failures.push('legacy transparent control dock is still rendered');
  if (checks.sharedControlButtonCount !== 3) {
    failures.push(`shared focus controls button count is ${checks.sharedControlButtonCount}`);
  }
  if (!checks.hasTimerRing) failures.push('missing timer ring');
  if (checks.hasTipText) failures.push('tip strip text is present');
  if (checks.hasFakePlantState) failures.push('fake plant state is present');
  const sceneTop = Number.isFinite(checks.sceneTop) ? checks.sceneTop : 0;
  const topRange = viewport.height >= 1100
    ? { min: sceneTop + 48, max: sceneTop + 124 }
    : viewport.height >= 1000
      ? { min: sceneTop + 48, max: sceneTop + 124 }
      : { min: 56, max: 68 };
  if (
    checks.leftTop === null
    || checks.rightTop === null
    || checks.leftTop < topRange.min
    || checks.leftTop > topRange.max
    || checks.rightTop < topRange.min
    || checks.rightTop > topRange.max
  ) {
    failures.push(
      `main cards top is outside the shared greenhouse stage range: leftTop=${checks.leftTop}, rightTop=${checks.rightTop}, range=${topRange.min}-${topRange.max}`,
    );
  }
  const heightRange = viewport.height >= 1100
    ? { min: 780, max: 940 }
    : viewport.height >= 1000
      ? { min: 760, max: 840 }
      : { min: 660, max: 730 };
  if (
    checks.leftHeight === null
    || checks.rightHeight === null
    || checks.leftHeight < heightRange.min
    || checks.leftHeight > heightRange.max
    || checks.rightHeight < heightRange.min
    || checks.rightHeight > heightRange.max
  ) {
    failures.push(
      `main card height is outside the shared greenhouse stage range: leftHeight=${checks.leftHeight}, rightHeight=${checks.rightHeight}, range=${heightRange.min}-${heightRange.max}`,
    );
  }
  const expectedBottom = checks.computedStoneOffset
    ? viewport.height - checks.computedStoneOffset
    : null;
  const bottomRange = expectedBottom === null
    ? (viewport.height >= 1100
        ? { min: 998, max: 1010 }
        : viewport.height >= 1000
          ? { min: 864, max: 876 }
          : { min: 744, max: 754 })
    : { min: Math.round(expectedBottom - 5), max: Math.round(expectedBottom + 5) };
  if (
    checks.leftBottom === null
    || checks.rightBottom === null
    || checks.leftBottom < bottomRange.min
    || checks.leftBottom > bottomRange.max
    || checks.rightBottom < bottomRange.min
    || checks.rightBottom > bottomRange.max
  ) {
    failures.push(
      `main cards bottom is outside the stone-edge range: leftBottom=${checks.leftBottom}, rightBottom=${checks.rightBottom}, range=${bottomRange.min}-${bottomRange.max}`,
    );
  }
  if (checks.mainCardBottomDelta === null || checks.mainCardBottomDelta > 4) {
    failures.push(`main card bottom delta is ${checks.mainCardBottomDelta}`);
  }
  if (
    checks.sceneLeft === null
    || checks.sceneRight === null
    || checks.rightLeft === null
    || checks.rightRight === null
    || checks.rightLeft < checks.sceneLeft
    || checks.rightRight > checks.sceneRight
  ) {
    failures.push(
      `right focus card overflows the scene: scene=${checks.sceneLeft}-${checks.sceneRight}, right=${checks.rightLeft}-${checks.rightRight}`,
    );
  }
  if (checks.rightBorderRadius === null || checks.rightBorderRadius < 16) {
    failures.push(`right card border radius is ${checks.rightBorderRadius}`);
  }
  if (checks.rightBackgroundAsset !== 'focustimerbackground.png' || !checks.rightBackgroundUsesFocusTimerImage) {
    failures.push(
      `right focus card background is not focustimerbackground.png: asset=${checks.rightBackgroundAsset}, styleMatch=${checks.rightBackgroundUsesFocusTimerImage}`,
    );
  }
  if (!checks.sidePanelContained) {
    failures.push(`right side panel is not contained; bottom gap is ${checks.sidePanelBottomGap}`);
  }
  if (checks.idleProgressValue !== '0') {
    failures.push(`idle progress value is ${checks.idleProgressValue}`);
  }
  if (!checks.settingsAnchorChecks?.hasPopover) {
    failures.push('settings popover did not open from the display button');
  } else {
    if (checks.settingsAnchorChecks.activePanel !== 'display') {
      failures.push(`settings popover active panel is ${checks.settingsAnchorChecks.activePanel}`);
    }
    if (
      checks.settingsAnchorChecks.popoverTopDelta === null
      || checks.settingsAnchorChecks.popoverTopDelta < 4
      || checks.settingsAnchorChecks.popoverTopDelta > 24
    ) {
      failures.push(`settings popover top delta is ${checks.settingsAnchorChecks.popoverTopDelta}`);
    }
    if (
      checks.settingsAnchorChecks.popoverHorizontalDelta === null
      || checks.settingsAnchorChecks.popoverHorizontalDelta > 380
    ) {
      failures.push(`settings popover horizontal delta is ${checks.settingsAnchorChecks.popoverHorizontalDelta}`);
    }
    if (!checks.settingsAnchorChecks.popoverInsideViewport) {
      failures.push('settings popover is outside viewport');
    }
  }
  if (!checks.controlsBelowRing) failures.push('shared focus controls are not below timer ring');
  if (!checks.rightCardBeforeBackdropFilter.includes('blur')) {
    failures.push(`right focus card does not apply the light blur layer: ${checks.rightCardBeforeBackdropFilter}`);
  }
  if (!String(checks.rightCardBeforeBackgroundImage ?? '').includes('condensation-mist')) {
    failures.push(`right focus card does not use shared condensation textures: ${checks.rightCardBeforeBackgroundImage}`);
  }
  if (!String(checks.rightCardAfterBackgroundImage ?? '').includes('condensation-droplets')) {
    failures.push(`right focus card detail layer does not use droplet texture: ${checks.rightCardAfterBackgroundImage}`);
  }
  if (!String(checks.leftShellBackgroundImage ?? '').includes('condensation-mist')) {
    failures.push(`left focus goal shell does not use condensation textures: ${checks.leftShellBackgroundImage}`);
  }
  if (!checks.leftShellBackdropFilter.includes('blur')) {
    failures.push(`left focus goal shell does not apply glass blur: ${checks.leftShellBackdropFilter}`);
  }
  if (!String(checks.sidePanelBackgroundImage ?? '').includes('condensation-mist')) {
    failures.push(`right focus side panel does not use condensation textures: ${checks.sidePanelBackgroundImage}`);
  }
  if (!checks.sidePanelBackdropFilter.includes('blur')) {
    failures.push(`right focus side panel does not apply glass blur: ${checks.sidePanelBackdropFilter}`);
  }
  if (!String(checks.controlButtonRippleBackground ?? '').includes('radial-gradient')) {
    failures.push('focus control buttons are missing click ripple feedback');
  }
  if (!checks.rightCardAfterAnimationName.includes('focusCardGrainShift')) {
    failures.push(`right focus card grain layer animation missing: ${checks.rightCardAfterAnimationName}`);
  }
  if (checks.topToolButtonCount !== 5) {
    failures.push(`top focus tool button count is ${checks.topToolButtonCount}`);
  }
  if (checks.topToolButtonBoxes?.length === 5) {
    const [firstBox] = checks.topToolButtonBoxes;
    const mismatchedBox = checks.topToolButtonBoxes.find((box) => (
      Math.abs(box.width - firstBox.width) > 1 || Math.abs(box.height - firstBox.height) > 1
    ));
    if (mismatchedBox) {
      failures.push(`top focus tool buttons are not the same size: ${JSON.stringify(checks.topToolButtonBoxes)}`);
    }
  }
  if (checks.displayToolHasFigmaShell !== false || checks.displayToolImageCount !== 0 || checks.displayToolSvgCount !== 1) {
    failures.push(
      `display settings tool must use the shared button shell and one SVG icon: figmaShell=${checks.displayToolHasFigmaShell}, imageCount=${checks.displayToolImageCount}, svgCount=${checks.displayToolSvgCount}`,
    );
  }
  if (checks.modePillImageCount !== 0 || checks.modePillArrowCount !== 1 || checks.modePillArrowTag !== 'svg') {
    failures.push(
      `timer mode pill should render only one SVG dropdown arrow: imageCount=${checks.modePillImageCount}, arrowCount=${checks.modePillArrowCount}, arrowTag=${checks.modePillArrowTag}`,
    );
  }
  if (!checks.sideToggleExists || checks.sideToggleExpanded !== 'true' || checks.sidePanelAriaHidden !== 'false') {
    failures.push(
      `right side collapse toggle default state is invalid: exists=${checks.sideToggleExists}, expanded=${checks.sideToggleExpanded}, hidden=${checks.sidePanelAriaHidden}`,
    );
  }
  if (!checks.collapseChecks?.canCollapse) {
    failures.push('right side panel collapse toggle cannot be activated');
  } else {
    if (
      checks.collapseChecks.mainState !== 'collapsed'
      || checks.collapseChecks.toggleExpanded !== 'false'
      || checks.collapseChecks.sidePanelHidden !== 'true'
    ) {
      failures.push(
        `right side panel did not collapse correctly: state=${checks.collapseChecks.mainState}, expanded=${checks.collapseChecks.toggleExpanded}, hidden=${checks.collapseChecks.sidePanelHidden}`,
      );
    }
    if (!checks.collapseChecks.timerStageStillVisible) {
      failures.push(
        `timer stage is not visible or wide enough after right side panel collapse: width=${checks.collapseChecks.timerStageWidth}, height=${checks.collapseChecks.timerStageHeight}`,
      );
    }
    if (
      checks.collapseChecks.sceneLeft === null
      || checks.collapseChecks.sceneRight === null
      || checks.collapseChecks.mainLeft === null
      || checks.collapseChecks.mainRight === null
      || checks.collapseChecks.mainLeft < checks.collapseChecks.sceneLeft
      || checks.collapseChecks.mainRight > checks.collapseChecks.sceneRight
    ) {
      failures.push(
        `collapsed right focus card overflows the scene: scene=${checks.collapseChecks.sceneLeft}-${checks.collapseChecks.sceneRight}, main=${checks.collapseChecks.mainLeft}-${checks.collapseChecks.mainRight}`,
      );
    }
    if (
      checks.collapseChecks.restoredState !== 'expanded'
      || checks.collapseChecks.restoredToggleExpanded !== 'true'
      || checks.collapseChecks.restoredSidePanelHidden !== 'false'
    ) {
      failures.push(
        `right side panel did not restore correctly: state=${checks.collapseChecks.restoredState}, expanded=${checks.collapseChecks.restoredToggleExpanded}, hidden=${checks.collapseChecks.restoredSidePanelHidden}`,
      );
    }
  }
  if (!checks.motionChecks?.tabBeforeTransition.includes('transform')) {
    failures.push(`goal tabs do not animate the indicator: ${checks.motionChecks?.tabBeforeTransition}`);
  }
  if (checks.motionChecks?.tabActiveAfterClick !== 'habits') {
    failures.push(`goal tabs did not switch to habits in motion check: ${checks.motionChecks?.tabActiveAfterClick}`);
  }
  if (
    !checks.motionChecks?.tabIndicatorTransform
    || checks.motionChecks.tabIndicatorTransform === 'none'
  ) {
    failures.push(`goal tab indicator did not move: ${checks.motionChecks?.tabIndicatorTransform}`);
  }
  if (!checks.motionChecks?.panelAnimationName.includes('focusGoalPanelIn')) {
    failures.push(`goal tab panel animation missing: ${checks.motionChecks?.panelAnimationName}`);
  }
  if (
    checks.motionChecks?.modeMenuOpenState !== 'open'
    || !checks.motionChecks?.modeMenuOpenAnimationName.includes('focusModeMenuIn')
  ) {
    failures.push(
      `mode menu open animation missing: state=${checks.motionChecks?.modeMenuOpenState}, animation=${checks.motionChecks?.modeMenuOpenAnimationName}`,
    );
  }
  if (
    !checks.motionChecks?.modeArrowOpenTransform
    || checks.motionChecks.modeArrowOpenTransform === 'none'
  ) {
    failures.push(`mode dropdown arrow did not rotate on open: ${checks.motionChecks?.modeArrowOpenTransform}`);
  }
  if (
    checks.motionChecks?.modeMenuClosingState !== 'closing'
    || !checks.motionChecks?.modeMenuClosingAnimationName.includes('focusModeMenuOut')
  ) {
    failures.push(
      `mode menu closing animation missing: state=${checks.motionChecks?.modeMenuClosingState}, animation=${checks.motionChecks?.modeMenuClosingAnimationName}`,
    );
  }

  if (failures.length > 0) {
    throw new Error(`Focus visual QA failed at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const extractArrayLiteral = (source, exportName) => {
  const match = source.match(new RegExp(`export const ${exportName} = \\[([\\s\\S]*?)\\] as const;`));
  if (!match) {
    throw new Error(`Unable to read ${exportName} from task manager scroll contracts`);
  }

  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]);
};

let taskManagerScrollContractsPromise = null;

const readTaskManagerScrollContracts = async () => {
  if (!taskManagerScrollContractsPromise) {
    taskManagerScrollContractsPromise = readFile(
      path.resolve('src/pages/task-manager/taskManagerScrollContracts.ts'),
      'utf8',
    ).then((source) => ({
      allowedTestIds: extractArrayLiteral(source, 'TASK_MANAGER_SCROLL_TEST_IDS'),
      allowedPrefixes: extractArrayLiteral(source, 'TASK_MANAGER_ALLOWED_SCROLL_TEST_ID_PREFIXES'),
      nonScrollShellTestIds: extractArrayLiteral(source, 'TASK_MANAGER_NON_SCROLL_SHELL_TEST_IDS'),
    }));
  }

  return taskManagerScrollContractsPromise;
};

const collectTaskManagerChecks = async (page, scrollContracts) => page.evaluate(async (contracts) => {
  const rectFor = (node) => {
    const rect = node?.getBoundingClientRect();
    return rect
      ? {
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      : null;
  };
  const hasVerticalOverflow = (node) => node.scrollHeight > node.clientHeight + 1;
  const hasHorizontalOverflow = (node) => node.scrollWidth > node.clientWidth + 1;
  const getOverflowDetails = (node) => ({
    testId: node.getAttribute('data-testid') ?? '',
    className: typeof node.className === 'string' ? node.className : '',
    scrollHeight: node.scrollHeight,
    clientHeight: node.clientHeight,
    scrollWidth: node.scrollWidth,
    clientWidth: node.clientWidth,
    verticalOverflow: hasVerticalOverflow(node),
    horizontalOverflow: hasHorizontalOverflow(node),
    overflowY: window.getComputedStyle(node).overflowY,
    overflowX: window.getComputedStyle(node).overflowX,
  });
  const isAllowedBusinessScroll = (testId) => (
    contracts.allowedTestIds.includes(testId)
    || contracts.allowedPrefixes.some((prefix) => testId.startsWith(prefix))
  );
  const requiredListDecorAssets = [
    'mq4ok10q-mudwp3s.png',
    'mq4ok10q-lxa2a5n.png',
    'mq4ok10q-4p7fht7.png',
    'mq4ok10q-8ue51ig.png',
    'mq4ok10q-5ebztwh.png',
  ];
  const forbiddenStatusStripLabels = ['全部任务', '未开始', '进行中', '待办', '已完成', '已暂停'];
  const findForbiddenStatusStrip = () => [...document.querySelectorAll('*')].find((node) => {
    if (!(node instanceof HTMLElement)) return false;
    const className = typeof node.className === 'string' ? node.className : '';
    const role = node.getAttribute('role') ?? '';
    const ariaLabel = node.getAttribute('aria-label') ?? '';
    const testId = node.getAttribute('data-testid') ?? '';
    const hasStripSemantics = testId === 'task-manager-status-strip'
      || className.includes('task-manager-status-strip')
      || className.includes('status-strip')
      || className.includes('task-manager-status-tabs')
      || role === 'tablist'
      || ariaLabel.includes('状态');
    if (!hasStripSemantics) return false;
    const text = node.textContent ?? '';
    return forbiddenStatusStripLabels.every((label) => text.includes(label));
  });
  const parsePx = (value) => {
    const parsed = Number.parseFloat(value ?? '');
    return Number.isFinite(parsed) ? parsed : null;
  };
  const parseCssColor = (value) => {
    if (!value) return null;
    const rgbMatch = value.match(/rgba?\(([^)]+)\)/i);
    if (rgbMatch) {
      const channels = rgbMatch[1]
        .split(/[\s,\/]+/)
        .map((part) => Number.parseFloat(part))
        .filter((channel) => Number.isFinite(channel));
      if (channels.length >= 3) return channels.slice(0, 3);
    }
    const srgbMatch = value.match(/color\(srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)/i);
    if (srgbMatch) {
      return srgbMatch.slice(1, 4).map((channel) => Math.round(Number.parseFloat(channel) * 255));
    }
    return null;
  };
  const relativeLuminance = ([r, g, b]) => {
    const normalize = (channel) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const [rr, gg, bb] = [normalize(r), normalize(g), normalize(b)];
    return 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
  };
  const contrastRatio = (foreground, background) => {
    const fg = parseCssColor(foreground);
    const bg = parseCssColor(background);
    if (!fg || !bg) return null;
    const lighter = Math.max(relativeLuminance(fg), relativeLuminance(bg));
    const darker = Math.min(relativeLuminance(fg), relativeLuminance(bg));
    return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
  };

  const scene = document.querySelector('[data-testid="task-manager-figma-scene"]');
  const sharedGreenhouseBackground = document.querySelector('[data-testid="lm-shared-greenhouse-background"]');
  const stage = document.querySelector('[data-testid="task-manager-stage"]');
  const workspace = document.querySelector('[data-testid="task-manager-workspace-shell"]');
  const toolbar = document.querySelector('[data-testid="task-manager-toolbar"]');
  const tableScroll = document.querySelector('[data-testid="task-manager-table-scroll"]');
  const tableHeaderViewport = document.querySelector('[data-testid="task-manager-table-header-viewport"]');
  const topBand = document.querySelector('[data-testid="task-manager-top-band"]');
  const topLine = document.querySelector('.task-manager-figma-scene__top-line');
  const topBoundary = document.querySelector('[data-testid="task-manager-top-boundary"]');
  const viewSwitchSurface = document.querySelector('[data-testid="task-manager-view-switch-surface"]');
  const todayProgress = document.querySelector('[data-testid="task-manager-today-progress"]');
  const viewPanel = document.querySelector('[data-testid="task-manager-view-panel"]');
  const hero = document.querySelector('.task-manager-figma-scene__hero');
  const forbiddenStatusStrip = findForbiddenStatusStrip();
  const listTitle = document.querySelector('.task-manager-table-row__title');
  const listTitleStyle = listTitle ? window.getComputedStyle(listTitle) : null;
  const viewSwitchButton = viewSwitchSurface?.querySelector('[role="tab"]');
  const viewSwitchButtonStyle = viewSwitchButton ? window.getComputedStyle(viewSwitchButton) : null;
  const viewSwitchStyle = viewSwitchSurface ? window.getComputedStyle(viewSwitchSurface) : null;
  const todayProgressStyle = todayProgress ? window.getComputedStyle(todayProgress) : null;
  const filterButton = document.querySelector('.task-manager-toolbar__filter-button');
  const recycleButton = document.querySelector('.task-manager-toolbar__icon-button:not(.task-manager-toolbar__filter-button)');
  const createButton = document.querySelector('.task-manager-toolbar__create');
  const filterButtonStyle = filterButton ? window.getComputedStyle(filterButton) : null;
  const createButtonStyle = createButton ? window.getComputedStyle(createButton) : null;
  const outerLeftDecor = document.querySelector('.task-manager-view-panel__decor--outer-left');
  const decorLayer = document.querySelector('.task-manager-view-panel__decor-layer');
  const viewPanelInner = document.querySelector('.task-manager-view-panel__inner');
  const viewPanelStyle = viewPanel ? window.getComputedStyle(viewPanel) : null;
  const viewPanelInnerStyle = viewPanelInner ? window.getComputedStyle(viewPanelInner) : null;
  const firstPill = document.querySelector('.task-manager-table-row__pill');
  const firstPillStyle = firstPill ? window.getComputedStyle(firstPill) : null;
  const customListRows = [...document.querySelectorAll('.task-manager-table-row')];
  const firstListRow = customListRows[0] ?? null;
  const firstListRowRect = firstListRow?.getBoundingClientRect();
  const antTableRows = tableScroll
    ? [...tableScroll.querySelectorAll('.ant-table-tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)')]
    : [];
  const listRowCount = customListRows.length > 0
    ? customListRows.length
    : Math.max(
      document.querySelectorAll('.task-manager-table-row__title').length,
      antTableRows.length,
    );
  const listDecorAssetNames = viewPanel
    ? [...viewPanel.querySelectorAll('[data-asset-name]')]
      .map((node) => node.getAttribute('data-asset-name'))
      .filter(Boolean)
    : [];
  const listDecorRequiredAssetCount = requiredListDecorAssets
    .filter((assetName) => listDecorAssetNames.includes(assetName)).length;

  const sceneStyle = scene ? window.getComputedStyle(scene) : null;
  const sharedGreenhouseBackgroundStyle = sharedGreenhouseBackground
    ? window.getComputedStyle(sharedGreenhouseBackground)
    : null;
  const stageStyle = stage ? window.getComputedStyle(stage) : null;
  const workspaceStyle = workspace ? window.getComputedStyle(workspace) : null;
  const workspaceBeforeStyle = workspace ? window.getComputedStyle(workspace, '::before') : null;
  const toolbarBox = toolbar?.getBoundingClientRect();
  const workspaceBox = workspace?.getBoundingClientRect();

  const allDataTestNodes = [...document.querySelectorAll('[data-testid]')];
  const scrollNodes = allDataTestNodes
    .filter((node) => hasVerticalOverflow(node) || hasHorizontalOverflow(node))
    .map(getOverflowDetails);
  const allowedScrollNodes = allDataTestNodes
    .filter((node) => isAllowedBusinessScroll(node.getAttribute('data-testid') ?? ''))
    .map((node) => {
      const style = window.getComputedStyle(node);
      const beforeStyle = window.getComputedStyle(node, '::before');
      const afterStyle = window.getComputedStyle(node, '::after');
      const borderX = (parsePx(style.borderLeftWidth) ?? 0) + (parsePx(style.borderRightWidth) ?? 0);
      const borderY = (parsePx(style.borderTopWidth) ?? 0) + (parsePx(style.borderBottomWidth) ?? 0);
      return {
        testId: node.getAttribute('data-testid') ?? '',
        className: typeof node.className === 'string' ? node.className : '',
        verticalOverflow: hasVerticalOverflow(node),
        horizontalOverflow: hasHorizontalOverflow(node),
        reservedWidth: Math.max(0, Math.round(node.offsetWidth - node.clientWidth - borderX)),
        reservedHeight: Math.max(0, Math.round(node.offsetHeight - node.clientHeight - borderY)),
        scrollbarWidth: style.scrollbarWidth,
        scrollbarGutter: style.scrollbarGutter,
        webkitTrackBackground: window.getComputedStyle(node, '::-webkit-scrollbar-track').backgroundColor,
        webkitCornerBackground: window.getComputedStyle(node, '::-webkit-scrollbar-corner').backgroundColor,
        maskImage: style.maskImage || style.webkitMaskImage || '',
        beforeBackground: beforeStyle.backgroundColor,
        afterBackground: afterStyle.backgroundColor,
      };
    });
  const unexpectedScrollNodes = scrollNodes.filter((item) => {
    if (isAllowedBusinessScroll(item.testId)) return false;
    if (
      item.testId === 'task-manager-table-header-viewport'
      && item.horizontalOverflow
      && item.overflowX === 'hidden'
      && !item.verticalOverflow
    ) {
      return false;
    }
    if (
      item.testId === 'task-manager-view-switch-surface'
      && item.horizontalOverflow
      && item.overflowX === 'visible'
      && !item.verticalOverflow
      && item.scrollWidth - item.clientWidth <= 36
    ) {
      return false;
    }
    return true;
  });
  const shellScrollDetails = contracts.nonScrollShellTestIds
    .map((testId) => {
      const node = document.querySelector(`[data-testid="${testId}"]`);
      return node ? getOverflowDetails(node) : { testId, missing: true };
    });

  const tableHeaderCells = tableHeaderViewport
    ? [...tableHeaderViewport.querySelectorAll('.task-manager-table-header__cell, .ant-table-thead th')]
    : [];
  const tableBodyFirstRowCells = tableScroll
    ? [...tableScroll.querySelectorAll('.task-manager-table-row:first-of-type > [data-column-key], .ant-table-tbody tr:not(.ant-table-measure-row) td')].slice(0, tableHeaderCells.length)
    : [];
  const customTableHeader = document.querySelector('[data-testid="task-manager-table-header"]');
  const customTableHeaderStyle = customTableHeader ? window.getComputedStyle(customTableHeader) : null;
  const tableHeaderRect = rectFor(customTableHeader);
  const tableScrollRect = rectFor(tableScroll);
  const tableColumnWidthDeltas = tableHeaderCells.map((cell, index) => {
    const bodyCell = tableBodyFirstRowCells[index];
    if (!bodyCell) return null;
    return Math.round(Math.abs(cell.getBoundingClientRect().width - bodyCell.getBoundingClientRect().width));
  });
  const viewSwitchButtons = viewSwitchSurface
    ? [...viewSwitchSurface.querySelectorAll('[role="tab"]')]
    : [];
  const viewSwitchButtonRects = viewSwitchButtons.map((button) => rectFor(button));
  const viewSwitchButtonWidths = viewSwitchButtonRects
    .map((rect) => rect?.width ?? null)
    .filter((value) => Number.isFinite(value));
  const viewSwitchButtonCenterDeltas = viewSwitchButtons.map((button) => {
    const buttonRect = button.getBoundingClientRect();
    const contentRects = [...button.querySelectorAll('img, span')]
      .map((node) => node.getBoundingClientRect());
    if (contentRects.length === 0) return null;
    const top = Math.min(...contentRects.map((rect) => rect.top));
    const bottom = Math.max(...contentRects.map((rect) => rect.bottom));
    return Math.round(Math.abs(((top + bottom) / 2) - ((buttonRect.top + buttonRect.bottom) / 2)));
  });
  const viewSwitchButtonWidthDelta = viewSwitchButtonWidths.length > 0
    ? Math.max(...viewSwitchButtonWidths) - Math.min(...viewSwitchButtonWidths)
    : null;
  const viewSwitchRect = rectFor(viewSwitchSurface);
  const viewSwitchIndicatorRect = rectFor(viewSwitchSurface?.querySelector('.task-manager-view-switch__indicator'));
  const lastViewSwitchButtonRect = viewSwitchButtonRects[viewSwitchButtonRects.length - 1] ?? null;
  const topLineRect = rectFor(topLine);
  const topBoundaryStyle = topBoundary ? window.getComputedStyle(topBoundary) : null;
  const topBoundaryBaselineValues = ['left', 'arc', 'right'].map((key) => {
    const raw = topBoundary?.getAttribute(`data-${key}-baseline`);
    return raw === null || raw === undefined ? null : Number.parseFloat(raw);
  });
  const topBoundaryBaselineDelta = topBoundaryBaselineValues.every((value) => Number.isFinite(value))
    ? Math.round((Math.max(...topBoundaryBaselineValues) - Math.min(...topBoundaryBaselineValues)) * 100) / 100
    : null;
  const outerLeftDecorRect = rectFor(outerLeftDecor);
  const viewPanelRect = rectFor(viewPanel);
  const workspaceRectForDecor = rectFor(workspace);

  const initial = {
    hasScene: Boolean(scene),
    hasStage: Boolean(stage),
    hasWorkspace: Boolean(workspace),
    hasToolbar: Boolean(toolbar),
    hasHero: Boolean(hero) || document.body.innerText.includes('六视图任务工作台'),
    hasTopBand: Boolean(topBand),
    hasTopLine: Boolean(topLine),
    hasUnifiedTopBoundary: Boolean(topBoundary),
    topBoundarySource: topBoundary?.getAttribute('data-boundary-source') ?? null,
    topBoundarySourceAsset: topBoundary?.getAttribute('data-source-asset') ?? null,
    topBoundaryViewBox: topBoundary?.getAttribute('viewBox') ?? null,
    topBoundaryOverflow: topBoundaryStyle?.overflow ?? null,
    topBoundaryLeftBaseline: topBoundary?.getAttribute('data-left-baseline') ?? null,
    topBoundaryArcBaseline: topBoundary?.getAttribute('data-arc-baseline') ?? null,
    topBoundaryRightBaseline: topBoundary?.getAttribute('data-right-baseline') ?? null,
    topBoundaryBaselineDelta,
    hasViewSwitchSurface: Boolean(viewSwitchSurface),
    viewSwitchAssetName: viewSwitchSurface?.getAttribute('data-asset-name') ?? null,
    viewSwitchButtonCount: viewSwitchSurface?.querySelectorAll('[role="tab"]').length ?? 0,
    hasTodayProgress: Boolean(todayProgress),
    todayProgressPlantAsset: todayProgress?.querySelector('[data-asset-name]')?.getAttribute('data-asset-name') ?? null,
    hasForbiddenStatusStrip: Boolean(forbiddenStatusStrip),
    forbiddenStatusStripText: forbiddenStatusStrip?.textContent?.trim() ?? '',
    hasViewPanel: Boolean(viewPanel),
    topBandAndViewPanelAreSiblings: Boolean(topBand && viewPanel && topBand.parentElement === viewPanel.parentElement),
    listDecorAssetNames,
    listDecorRequiredAssetCount,
    listRowCount,
    listRowPlantAssetCount: document.querySelectorAll('[data-asset-name="mq4ok10q-vzmdva7.png"]').length,
    listTitleDataColor: listTitle?.getAttribute('data-figma-color') ?? null,
    listTitleColor: listTitleStyle?.color ?? null,
    listTitleFontSize: listTitleStyle ? parsePx(listTitleStyle.fontSize) : null,
    firstListRowHeight: firstListRowRect ? Math.round(firstListRowRect.height) : null,
    usesAntTable: Boolean(tableScroll?.querySelector('.ant-table') || document.querySelector('.task-manager-table.ant-table')),
    topBandHeight: topBand ? Math.round(topBand.getBoundingClientRect().height) : null,
    viewSwitchFontSize: viewSwitchButtonStyle ? parsePx(viewSwitchButtonStyle.fontSize) : null,
    viewSwitchBackgroundImage: viewSwitchStyle?.backgroundImage ?? '',
    viewSwitchInlineBackgroundImage: viewSwitchSurface?.style.backgroundImage ?? '',
    viewSwitchIndicatorCount: viewSwitchSurface?.querySelectorAll('.task-manager-view-switch__indicator').length ?? 0,
    viewSwitchIndicatorTransition: viewSwitchSurface
      ? window.getComputedStyle(viewSwitchSurface.querySelector('.task-manager-view-switch__indicator') ?? viewSwitchSurface).transitionProperty
      : null,
    viewSwitchIndexVar: viewSwitchStyle?.getPropertyValue('--task-manager-view-index').trim() ?? null,
    viewSwitchCountVar: viewSwitchStyle?.getPropertyValue('--task-manager-view-count').trim() ?? null,
    viewSwitchButtonWidthDelta,
    viewSwitchButtonCenterDeltas,
    viewSwitchLastButtonRightGap: viewSwitchRect && lastViewSwitchButtonRect
      ? Math.round(viewSwitchRect.right - lastViewSwitchButtonRect.right)
      : null,
    legacyViewSwitchBottomSignedDeltaToTopLine: viewSwitchRect && topLineRect
      ? Math.round(viewSwitchRect.bottom - topLineRect.top)
      : null,
    legacyViewSwitchBottomDeltaToTopLine: viewSwitchRect && topLineRect
      ? Math.round(Math.abs(viewSwitchRect.bottom - topLineRect.top))
      : null,
    viewSwitchIndicatorBottomGap: viewSwitchRect && viewSwitchIndicatorRect
      ? Math.round(viewSwitchRect.bottom - viewSwitchIndicatorRect.bottom)
      : null,
    viewPanelOverflow: viewPanelStyle?.overflow ?? null,
    viewPanelInnerOverflow: viewPanelInnerStyle?.overflow ?? null,
    outerLeftDecorAssetName: outerLeftDecor?.getAttribute('data-asset-name') ?? null,
    outerLeftDecorParentIsPanel: Boolean(outerLeftDecor && viewPanel && outerLeftDecor.parentElement === viewPanel),
    outerLeftDecorParentIsDecorLayer: Boolean(outerLeftDecor && decorLayer && outerLeftDecor.parentElement === decorLayer),
    outerLeftDecorExtendsOutsidePanel: Boolean(
      outerLeftDecor
      && viewPanel
      && outerLeftDecor.getBoundingClientRect().left < viewPanel.getBoundingClientRect().left
    ),
    outerLeftDecorInsideWorkspaceClip: Boolean(
      outerLeftDecorRect
      && workspaceRectForDecor
      && outerLeftDecorRect.left >= workspaceRectForDecor.left - 1
      && outerLeftDecorRect.right <= workspaceRectForDecor.right + 1
      && outerLeftDecorRect.top >= workspaceRectForDecor.top - 24
    ),
    firstPillColor: firstPillStyle?.color ?? null,
    firstPillBackground: firstPillStyle?.backgroundColor ?? null,
    firstPillContrastRatio: firstPillStyle
      ? contrastRatio(firstPillStyle.color, firstPillStyle.backgroundColor)
      : null,
    todayProgressHeight: todayProgress ? Math.round(todayProgress.getBoundingClientRect().height) : null,
    filterButtonHeight: filterButton ? Math.round(filterButton.getBoundingClientRect().height) : null,
    recycleButtonHeight: recycleButton ? Math.round(recycleButton.getBoundingClientRect().height) : null,
    createButtonHeight: createButton ? Math.round(createButton.getBoundingClientRect().height) : null,
    createButtonFontSize: createButtonStyle ? parsePx(createButtonStyle.fontSize) : null,
    filterButtonFontSize: filterButtonStyle ? parsePx(filterButtonStyle.fontSize) : null,
    toolbarActionTopDelta: (() => {
      const rects = [filterButton, recycleButton, createButton]
        .filter(Boolean)
        .map((node) => node.getBoundingClientRect());
      if (rects.length < 2) return null;
      const tops = rects.map((rect) => rect.top);
      return Math.round(Math.max(...tops) - Math.min(...tops));
    })(),
    sceneBackgroundAsset: scene?.getAttribute('data-background-asset') ?? null,
    sceneBackgroundSource: scene?.getAttribute('data-background-source') ?? null,
    sceneBackgroundImage: sceneStyle?.backgroundImage ?? '',
    sceneBackgroundColor: sceneStyle?.backgroundColor ?? '',
    hasSharedGreenhouseBackground: Boolean(sharedGreenhouseBackground),
    sharedViewportBackgroundAsset: sharedGreenhouseBackground?.getAttribute('data-background-asset') ?? null,
    sharedViewportBackgroundImage: sharedGreenhouseBackgroundStyle?.backgroundImage ?? '',
    sharedViewportBackgroundPosition: sharedGreenhouseBackgroundStyle?.backgroundPosition ?? null,
    sceneOverflowX: sceneStyle?.overflowX ?? null,
    sceneOverflowY: sceneStyle?.overflowY ?? null,
    stageOverflowX: stageStyle?.overflowX ?? null,
    stageOverflowY: stageStyle?.overflowY ?? null,
    workspaceOverflowX: workspaceStyle?.overflowX ?? null,
    workspaceOverflowY: workspaceStyle?.overflowY ?? null,
    sceneRect: rectFor(scene),
    stageRect: rectFor(stage),
    workspaceRect: rectFor(workspace),
    toolbarRect: rectFor(toolbar),
    viewportHeight: window.innerHeight,
    viewportWidth: window.innerWidth,
    documentScrollHeight: document.documentElement.scrollHeight,
    documentClientHeight: document.documentElement.clientHeight,
    documentScrollWidth: document.documentElement.scrollWidth,
    documentClientWidth: document.documentElement.clientWidth,
    bodyScrollHeight: document.body.scrollHeight,
    bodyClientHeight: document.body.clientHeight,
    toolbarOverflowsWidth: Boolean(toolbarBox && workspaceBox && toolbarBox.right > workspaceBox.right + 1),
    toolbarScrolls: Boolean(toolbar && (hasVerticalOverflow(toolbar) || hasHorizontalOverflow(toolbar))),
    scrollContracts: contracts,
    scrollNodes,
    allowedScrollNodes,
    unexpectedScrollNodes,
    shellScrollDetails,
    table: {
      hasScroll: Boolean(tableScroll),
      scrollHasTransientClass: tableScroll?.classList.contains('transient-scrollbars') ?? false,
      hasStickyHolder: Boolean(tableScroll?.querySelector('.ant-table-sticky-holder')),
      hasHeaderViewport: Boolean(tableHeaderViewport),
      headerInsideBodyScroll: Boolean(customTableHeader && tableScroll?.contains(customTableHeader)),
      headerViewportContainsHeader: Boolean(customTableHeader && tableHeaderViewport?.contains(customTableHeader)),
      headerPosition: customTableHeaderStyle?.position ?? null,
      headerTop: customTableHeaderStyle?.top ?? null,
      headerBottomToBodyTopDelta: tableHeaderRect && tableScrollRect
        ? Math.round(tableHeaderRect.bottom - tableScrollRect.top)
        : null,
      headerFontSize: customTableHeaderStyle ? parsePx(customTableHeaderStyle.fontSize) : null,
      headerCellCount: tableHeaderCells.length,
      bodyCellCount: tableBodyFirstRowCells.length,
      columnWidthDeltas: tableColumnWidthDeltas,
      maxColumnWidthDelta: Math.max(0, ...tableColumnWidthDeltas.filter((value) => value !== null)),
    },
  };

  const kanbanButton = document.querySelector('[data-testid="task-manager-view-kanban"]');
  if (kanbanButton instanceof HTMLElement) {
    kanbanButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 420));
  }
  const firstTaskCard = document.querySelector('.task-manager-task-card');
  const firstTaskCardStyle = firstTaskCard ? window.getComputedStyle(firstTaskCard) : null;
  const kanbanTaskCardCount = document.querySelectorAll('.task-manager-task-card').length;
  const kanbanHeaders = [...document.querySelectorAll('.task-manager-kanban__column-header')];
  const kanbanSharedCards = [...document.querySelectorAll('.task-manager-draggable-task-card--kanban')];
  const kanbanSharedHandle = kanbanSharedCards[0]?.querySelector('.task-manager-draggable-task-card__handle');
  const kanbanSharedActions = kanbanSharedCards[0]?.querySelector('.task-manager-draggable-task-card__actions');
  const kanbanDroppables = [...document.querySelectorAll('.task-manager-kanban__column')];
  const firstTaskCardContain = firstTaskCardStyle?.contain ?? null;
  const kanbanSnapshot = {
    badgeBackgrounds: [
      ...document.querySelectorAll(
        '.task-manager-kanban__count .ant-badge-count, .task-manager-kanban__badge, [data-testid^="task-manager-kanban-count"]',
      ),
    ].map((node) => window.getComputedStyle(node).backgroundColor),
    taskCardCount: kanbanTaskCardCount,
    headerCount: kanbanHeaders.length,
    translucentHeaderCount: kanbanHeaders.filter((header) => header.classList.contains('task-manager-translucent-header')).length,
    headersUsingTopSwitchAsset: kanbanHeaders.filter((header) => (
      header.classList.contains('task-manager-material-header')
      || header.getAttribute('data-asset-name') === 'mq4ok10i-z94853y.svg'
      || String(header.getAttribute('style') ?? '').includes('mq4ok10i-z94853y')
      || String(window.getComputedStyle(header).backgroundImage ?? '').includes('mq4ok10i-z94853y')
    )).length,
    firstTaskCardBackground: firstTaskCardStyle?.backgroundImage || firstTaskCardStyle?.backgroundColor || null,
    firstTaskCardBorderRadius: firstTaskCardStyle ? parsePx(firstTaskCardStyle.borderTopLeftRadius) : null,
    firstTaskCardBorderColor: firstTaskCardStyle?.borderTopColor ?? null,
    firstTaskCardBoxShadow: firstTaskCardStyle?.boxShadow ?? null,
    sharedCardCount: kanbanSharedCards.length,
    sharedCardKind: kanbanSharedCards[0]?.getAttribute('data-dnd-card-kind') ?? null,
    sharedHandleExists: Boolean(kanbanSharedHandle),
    sharedHandleTagName: kanbanSharedHandle?.tagName ?? null,
    sharedHandleRole: kanbanSharedHandle?.getAttribute('role') ?? null,
    sharedHandleTabIndex: kanbanSharedHandle?.getAttribute('tabindex') ?? null,
    sharedHandleContainsButton: Boolean(kanbanSharedHandle?.querySelector('button')),
    sharedActionsInsideHandle: Boolean(kanbanSharedHandle && kanbanSharedActions && kanbanSharedHandle.contains(kanbanSharedActions)),
    clonePortalDroppableCount: kanbanDroppables.filter((node) => node.getAttribute('data-dnd-render-clone') === 'body-portal').length,
    ignoreContainerClippingCount: kanbanDroppables.filter((node) => node.getAttribute('data-dnd-ignore-container-clipping') === 'true').length,
    firstTaskCardContain,
  };
  const quadrantButton = document.querySelector('[data-testid="task-manager-view-quadrant"]');
  if (quadrantButton instanceof HTMLElement) {
    quadrantButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 420));
  }
  const firstQuadrantTask = document.querySelector('.task-manager-quadrant__task');
  const firstQuadrantTaskStyle = firstQuadrantTask ? window.getComputedStyle(firstQuadrantTask) : null;
  const quadrantHeaders = [...document.querySelectorAll('.task-manager-quadrant__header')];
  const quadrantTaskMain = document.querySelector('.task-manager-draggable-task-card--quadrant .task-manager-draggable-task-card__handle');
  const quadrantTaskActions = document.querySelector('.task-manager-draggable-task-card--quadrant .task-manager-draggable-task-card__actions');
  const quadrantTaskView = document.querySelector('.task-manager-quadrant__task-view');
  const quadrantTaskCount = document.querySelectorAll('.task-manager-quadrant__task').length;
  const quadrantSharedCards = [...document.querySelectorAll('.task-manager-draggable-task-card--quadrant')];
  const quadrantDroppables = [...document.querySelectorAll('.task-manager-quadrant__cell')];
  const firstQuadrantContain = firstQuadrantTaskStyle?.contain ?? null;
  const quadrantSnapshot = {
    headerCount: quadrantHeaders.length,
    translucentHeaderCount: quadrantHeaders.filter((header) => header.classList.contains('task-manager-translucent-header')).length,
    materialHeaderCount: quadrantHeaders.filter((header) => header.classList.contains('task-manager-material-header')).length,
    taskCount: quadrantTaskCount,
    firstTaskBackground: firstQuadrantTaskStyle?.backgroundImage || firstQuadrantTaskStyle?.backgroundColor || null,
    firstTaskBorderRadius: firstQuadrantTaskStyle ? parsePx(firstQuadrantTaskStyle.borderTopLeftRadius) : null,
    firstTaskBorderColor: firstQuadrantTaskStyle?.borderTopColor ?? null,
    firstTaskBoxShadow: firstQuadrantTaskStyle?.boxShadow ?? null,
    hasTaskMainHandle: Boolean(quadrantTaskMain),
    taskMainTagName: quadrantTaskMain?.tagName ?? null,
    taskMainRole: quadrantTaskMain?.getAttribute('role') ?? null,
    taskMainTabIndex: quadrantTaskMain?.getAttribute('tabindex') ?? null,
    taskMainContainsButton: Boolean(quadrantTaskMain?.querySelector('button')),
    taskViewButtonCount: document.querySelectorAll('.task-manager-quadrant__task-view').length,
    hasTaskViewButton: Boolean(quadrantTaskView),
    taskViewTagName: quadrantTaskView?.tagName ?? null,
    actionsInsideMainHandle: Boolean(quadrantTaskMain && quadrantTaskActions && quadrantTaskMain.contains(quadrantTaskActions)),
    sharedCardCount: quadrantSharedCards.length,
    sharedCardKind: quadrantSharedCards[0]?.getAttribute('data-dnd-card-kind') ?? null,
    clonePortalDroppableCount: quadrantDroppables.filter((node) => node.getAttribute('data-dnd-render-clone') === 'body-portal').length,
    ignoreContainerClippingCount: quadrantDroppables.filter((node) => node.getAttribute('data-dnd-ignore-container-clipping') === 'true').length,
    firstTaskContain: firstQuadrantContain,
  };

  const calendarButton = document.querySelector('[data-testid="task-manager-view-calendar"]');
  if (calendarButton instanceof HTMLElement) {
    calendarButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 420));
  }
  const calendarScroll = document.querySelector('[data-testid="task-manager-calendar-scroll"]');
  const calendarHeader = document.querySelector('.task-manager-calendar__header');
  const calendarBody = document.querySelector('.task-manager-calendar .ant-picker-body');
  const calendarScrollStyle = calendarScroll ? window.getComputedStyle(calendarScroll) : null;
  const calendarHeaderStyle = calendarHeader ? window.getComputedStyle(calendarHeader) : null;
  const calendarBodyStyle = calendarBody ? window.getComputedStyle(calendarBody) : null;
  const calendarSnapshot = {
    hasScroll: Boolean(calendarScroll),
    scrollHasTransientClass: calendarScroll?.classList.contains('transient-scrollbars') ?? false,
    scrollHasFadeClass: calendarScroll?.classList.contains('task-manager-scroll-fade-y') ?? false,
    headerIsTranslucent: calendarHeader?.classList.contains('task-manager-translucent-header') ?? false,
    headerPosition: calendarHeaderStyle?.position ?? null,
    headerTop: calendarHeaderStyle?.top ?? null,
    scrollMaskImage: calendarScrollStyle?.maskImage || calendarScrollStyle?.webkitMaskImage || '',
    bodyMaskImage: calendarBodyStyle?.maskImage || calendarBodyStyle?.webkitMaskImage || '',
  };

  const progressButton = document.querySelector('[data-testid="task-manager-view-progress"]');
  if (progressButton instanceof HTMLElement) {
    progressButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 420));
  }
  const progressView = document.querySelector('.task-manager-progress');
  const progressProjects = document.querySelector('[data-testid="task-manager-progress-scroll"]');
  const progressRecords = document.querySelector('[data-testid="task-manager-progress-record-scroll"]');
  const progressRecordHeading = document.querySelector('.task-manager-progress__record-heading');
  const progressStyle = progressView ? window.getComputedStyle(progressView) : null;
  const progressRecordHeadingStyle = progressRecordHeading ? window.getComputedStyle(progressRecordHeading) : null;
  const progressViewStyle = progressView ? window.getComputedStyle(progressView) : null;
  const progressColumns = progressStyle?.gridTemplateColumns
    ?.split(' ')
    .map((column) => Number.parseFloat(column))
    .filter((column) => Number.isFinite(column)) ?? [];
  const progressProjectsBox = progressProjects?.getBoundingClientRect();
  const progressRecordsBox = progressRecords?.getBoundingClientRect();
  const progressProjectsRect = rectFor(progressProjects);
  const progressRecordsRect = rectFor(progressRecords);
  const progressProjectsStyle = progressProjects ? window.getComputedStyle(progressProjects) : null;
  const progressRecordsStyle = progressRecords ? window.getComputedStyle(progressRecords) : null;
  const progressRecordsRightOfProjects = Boolean(
    progressProjectsBox
    && progressRecordsBox
    && progressRecordsBox.left > progressProjectsBox.left
    && progressRecordsBox.left >= progressProjectsBox.right - 2
  );
  const progressSnapshot = {
    hasView: Boolean(progressView),
    gridTemplateColumns: progressStyle?.gridTemplateColumns ?? null,
    numericColumnCount: progressColumns.length,
    firstColumnWidth: progressColumns[0] ?? null,
    secondColumnWidth: progressColumns[1] ?? null,
    projectsHasTransientClass: progressProjects?.classList.contains('transient-scrollbars') ?? false,
    recordsHasTransientClass: progressRecords?.classList.contains('transient-scrollbars') ?? false,
    projectsHasFadeClass: progressProjects?.classList.contains('task-manager-scroll-fade-y') ?? false,
    recordsHasFadeClass: progressRecords?.classList.contains('task-manager-scroll-fade-y') ?? false,
    rootHasFadeClass: progressView?.classList.contains('task-manager-scroll-fade-y') ?? false,
    rootMaskImage: progressViewStyle?.maskImage || progressViewStyle?.webkitMaskImage || '',
    projectsMaskImage: progressProjectsStyle?.maskImage || progressProjectsStyle?.webkitMaskImage || '',
    recordsMaskImage: progressRecordsStyle?.maskImage || progressRecordsStyle?.webkitMaskImage || '',
    recordHeadingExists: Boolean(progressRecordHeading),
    recordHeadingClassName: typeof progressRecordHeading?.className === 'string' ? progressRecordHeading.className : '',
    recordHeadingPosition: progressRecordHeadingStyle?.position ?? null,
    recordHeadingText: progressRecordHeading?.textContent?.trim() ?? null,
    recordHeadingInsideScroll: Boolean(progressRecords && progressRecordHeading && progressRecords.contains(progressRecordHeading)),
    projectsRect: progressProjectsRect,
    recordsRect: progressRecordsRect,
    recordsRightOfProjects: progressRecordsRightOfProjects,
  };

  const ganttButton = document.querySelector('[data-testid="task-manager-view-gantt"]');
  if (ganttButton instanceof HTMLElement) {
    ganttButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 420));
  }

  const ganttScroll = document.querySelector('[data-testid="task-manager-gantt-scroll-container"]');
  const ganttControls = document.querySelector('.task-manager-gantt__controls');
  const ganttContent = document.querySelector('[data-testid="task-gantt-content"]');
  const ganttView = document.querySelector('.task-manager-gantt');
  const ganttHeaderLabel = document.querySelector('[data-testid="task-gantt-header-label"]');
  const ganttResizeHandle = document.querySelector('[data-testid="task-gantt-label-resize-handle"]');
  const ganttMaterialNodes = [...document.querySelectorAll('.task-manager-gantt__material')];
  const ganttWeekendNodes = [...document.querySelectorAll('.task-manager-gantt__header-day--weekend, .task-manager-gantt__grid-day--weekend')];
  const ganttTodayNodes = [...document.querySelectorAll('.task-manager-gantt__header-day--today, .task-manager-gantt__grid-day--today')];
  const ganttHeaderDay = document.querySelector('.task-manager-gantt__header-day');
  const ganttRows = [...document.querySelectorAll('.task-manager-gantt__row')];
  const ganttHeaderDays = [...document.querySelectorAll('.task-manager-gantt__header-day')];
  const headerLabelClasses = [...(ganttHeaderLabel?.classList ?? [])];
  const headerDayClasses = [...(ganttHeaderDay?.classList ?? [])];
  const ganttControlsRect = rectFor(ganttControls);
  const ganttViewRect = rectFor(ganttView);

  return {
    ...initial,
    kanban: kanbanSnapshot,
    quadrant: quadrantSnapshot,
    progress: progressSnapshot,
    calendar: calendarSnapshot,
    gantt: {
      hasScroll: Boolean(ganttScroll),
      scrollHasTransientClass: ganttScroll?.classList.contains('transient-scrollbars') ?? false,
      hasHeaderLabel: Boolean(ganttHeaderLabel),
      hasResizeHandle: Boolean(ganttResizeHandle),
      resizeHandleRole: ganttResizeHandle?.getAttribute('role') ?? null,
      resizeHandleLabel: ganttResizeHandle?.getAttribute('aria-label') ?? null,
      materialNodeCount: ganttMaterialNodes.length,
      headerAndTimelineShareMaterial: headerLabelClasses.includes('task-manager-gantt__material')
        && headerDayClasses.includes('task-manager-gantt__material'),
      weekendNodeCount: ganttWeekendNodes.length,
      todayNodeCount: ganttTodayNodes.length,
      rowCount: ganttRows.length,
      headerDayCount: ganttHeaderDays.length,
      visibleDayCount: Number.parseInt(ganttContent?.getAttribute('data-visible-day-count') ?? '', 10) || null,
      rangeStart: ganttContent?.getAttribute('data-range-start') ?? null,
      rangeEnd: ganttContent?.getAttribute('data-range-end') ?? null,
      hasForwardTenButton: Boolean([...document.querySelectorAll('.task-manager-gantt__controls button')]
        .some((button) => button.textContent?.includes('后10天'))),
      hasEmptyGridNote: Boolean(document.querySelector('[data-testid="task-gantt-empty-grid-note"]')),
      hasEmptyGridText: document.body.innerText.includes('当前范围暂无任务'),
      controlsTopGap: ganttControlsRect && ganttViewRect ? Math.round(ganttControlsRect.top - ganttViewRect.top) : null,
      scrollDetails: ganttScroll ? getOverflowDetails(ganttScroll) : null,
    },
    workspaceBackdropLayer: {
      beforeContent: workspaceBeforeStyle?.content ?? null,
      beforeBackground: workspaceBeforeStyle?.backgroundImage || workspaceBeforeStyle?.backgroundColor || null,
      beforeBackdropFilter: workspaceBeforeStyle?.backdropFilter || workspaceBeforeStyle?.webkitBackdropFilter || null,
    },
  };
}, scrollContracts);

const assertTaskManagerChecks = (checks, viewport) => {
  const failures = [];
  if (!checks.hasScene) failures.push('missing task manager scene');
  if (!checks.hasStage) failures.push('missing task manager stage');
  if (!checks.hasWorkspace) failures.push('missing task manager workspace shell');
  if (!checks.hasToolbar) failures.push('missing task manager toolbar');
  if (checks.hasHero) failures.push('forbidden task manager hero/title copy is still rendered');
  if (!checks.hasTopBand) failures.push('missing task manager top band');
  if (!checks.hasViewPanel) failures.push('missing task manager shared view panel');
  if (!checks.topBandAndViewPanelAreSiblings) {
    failures.push('task manager top band and shared view panel must be sibling surfaces');
  }
  if (!checks.hasViewSwitchSurface || checks.viewSwitchAssetName !== 'mq4ok10i-z94853y.svg') {
    failures.push(`view switch surface asset is invalid: ${checks.viewSwitchAssetName}`);
  }
  if (checks.viewSwitchButtonCount !== 6) {
    failures.push(`view switch must contain 6 tabs in one surface, got ${checks.viewSwitchButtonCount}`);
  }
  if (!checks.hasTodayProgress || checks.todayProgressPlantAsset !== 'mq4ok10q-zg034dt.png') {
    failures.push(`today progress card is missing or uses wrong plant asset: ${checks.todayProgressPlantAsset}`);
  }
  if (checks.hasForbiddenStatusStrip) {
    failures.push(`forbidden horizontal status strip is rendered: ${checks.forbiddenStatusStripText}`);
  }
  if (checks.listDecorRequiredAssetCount < 5) {
    failures.push(
      `shared view panel Figma decoration assets are incomplete: ${checks.listDecorRequiredAssetCount}/5 (${checks.listDecorAssetNames.join(', ')})`,
    );
  }
  if (checks.listRowPlantAssetCount < checks.listRowCount) {
    failures.push(`task row plant asset count is ${checks.listRowPlantAssetCount}/${checks.listRowCount}`);
  }
  if (checks.usesAntTable) {
    failures.push('list view still renders AntD Table');
  }
  const titleIsFigmaGreen = checks.listTitleDataColor === '#206236'
    || checks.listTitleColor === 'rgb(32, 98, 54)'
    || checks.listTitleColor === '#206236';
  if (checks.listRowCount > 0 && !titleIsFigmaGreen) {
    failures.push(`task title color is not Figma green: data=${checks.listTitleDataColor}, computed=${checks.listTitleColor}`);
  }
  if (
    checks.listRowCount > 0
    && (checks.listTitleFontSize === null || checks.listTitleFontSize < 15 || checks.listTitleFontSize > 17)
  ) {
    failures.push(`task title font size is outside product density range: ${checks.listTitleFontSize}`);
  }
  if (checks.table.headerFontSize === null || checks.table.headerFontSize > 17) {
    failures.push(`table header font size is too large: ${checks.table.headerFontSize}`);
  }
  if (checks.listRowCount > 0 && (checks.firstListRowHeight === null || checks.firstListRowHeight > 96)) {
    failures.push(`task row height is too large: ${checks.firstListRowHeight}`);
  }
  if (checks.topBandHeight === null || checks.topBandHeight > 112) {
    failures.push(`top band is too tall for product density: ${checks.topBandHeight}`);
  }
  if (checks.viewSwitchFontSize === null || checks.viewSwitchFontSize > 17) {
    failures.push(`view switch font size is too large: ${checks.viewSwitchFontSize}`);
  }
  if (
    !checks.hasUnifiedTopBoundary
    || checks.topBoundarySource !== 'unified-svg'
    || checks.topBoundarySourceAsset !== 'mq4ok10i-z94853y.svg'
  ) {
    failures.push(
      `view switch must use a unified top boundary sourced from the Figma curved SVG: has=${checks.hasUnifiedTopBoundary}, source=${checks.topBoundarySource}, asset=${checks.topBoundarySourceAsset}`,
    );
  }
  if (checks.hasTopLine) {
    failures.push('legacy independent task-manager top-line is still rendered');
  }
  if (checks.topBoundaryOverflow !== 'visible') {
    failures.push(`unified top boundary must allow the right line to extend from the same SVG path: overflow=${checks.topBoundaryOverflow}`);
  }
  if (checks.topBoundaryBaselineDelta === null || checks.topBoundaryBaselineDelta > 1) {
    failures.push(
      `unified top boundary baselines are not co-linear: left=${checks.topBoundaryLeftBaseline}, arc=${checks.topBoundaryArcBaseline}, right=${checks.topBoundaryRightBaseline}, delta=${checks.topBoundaryBaselineDelta}`,
    );
  }
  if (checks.viewSwitchIndicatorCount !== 1 || !String(checks.viewSwitchIndicatorTransition ?? '').includes('transform')) {
    failures.push(
      `view switch sliding indicator is invalid: count=${checks.viewSwitchIndicatorCount}, transition=${checks.viewSwitchIndicatorTransition}`,
    );
  }
  if (checks.viewSwitchCountVar !== '6') {
    failures.push(`view switch count CSS var changed: ${checks.viewSwitchCountVar}`);
  }
  if (checks.viewSwitchButtonWidthDelta === null || checks.viewSwitchButtonWidthDelta > 2) {
    failures.push(`view switch buttons are not evenly distributed: delta=${checks.viewSwitchButtonWidthDelta}`);
  }
  const offCenterButton = (checks.viewSwitchButtonCenterDeltas ?? []).find((delta) => delta !== null && delta > 3);
  if (offCenterButton !== undefined) {
    failures.push(`view switch button content is not vertically centered: deltas=${JSON.stringify(checks.viewSwitchButtonCenterDeltas)}`);
  }
  if (checks.viewSwitchLastButtonRightGap === null || checks.viewSwitchLastButtonRightGap < 38) {
    failures.push(`view switch last button overlaps the curved reserve area: gap=${checks.viewSwitchLastButtonRightGap}`);
  }
  if (checks.viewSwitchIndicatorBottomGap === null || checks.viewSwitchIndicatorBottomGap > 4) {
    failures.push(`view switch active underline is visually too high above the bottom border: gap=${checks.viewSwitchIndicatorBottomGap}`);
  }
  if (checks.viewPanelOverflow !== 'visible' || checks.viewPanelInnerOverflow !== 'hidden') {
    failures.push(
      `view panel overflow layering changed: outer=${checks.viewPanelOverflow}, inner=${checks.viewPanelInnerOverflow}`,
    );
  }
  if (
    checks.outerLeftDecorAssetName !== 'mq4ok10q-5ebztwh.png'
    || !checks.outerLeftDecorParentIsDecorLayer
    || !checks.outerLeftDecorExtendsOutsidePanel
    || !checks.outerLeftDecorInsideWorkspaceClip
  ) {
    failures.push(
      `left vine decor is clipped or placed in the wrong layer: asset=${checks.outerLeftDecorAssetName}, parentIsDecorLayer=${checks.outerLeftDecorParentIsDecorLayer}, extends=${checks.outerLeftDecorExtendsOutsidePanel}, insideWorkspace=${checks.outerLeftDecorInsideWorkspaceClip}`,
    );
  }
  if (checks.firstPillContrastRatio !== null && checks.firstPillContrastRatio < 3.6) {
    failures.push(
      `list pill contrast is too low: ratio=${checks.firstPillContrastRatio}, color=${checks.firstPillColor}, background=${checks.firstPillBackground}`,
    );
  }
  if (checks.toolbarActionTopDelta !== null && checks.toolbarActionTopDelta > 8) {
    failures.push(`toolbar action buttons are vertically misaligned: delta=${checks.toolbarActionTopDelta}`);
  }
  if (
    [checks.filterButtonHeight, checks.recycleButtonHeight, checks.createButtonHeight].some((height) => height === null || height > 46)
  ) {
    failures.push(
      `toolbar action buttons are too tall: filter=${checks.filterButtonHeight}, recycle=${checks.recycleButtonHeight}, create=${checks.createButtonHeight}`,
    );
  }
  if (checks.todayProgressHeight === null || checks.todayProgressHeight > 64) {
    failures.push(`today progress card is too tall: ${checks.todayProgressHeight}`);
  }
  if (checks.createButtonFontSize === null || checks.createButtonFontSize > 16 || checks.filterButtonFontSize === null || checks.filterButtonFontSize > 16) {
    failures.push(
      `toolbar button font size is too large: filter=${checks.filterButtonFontSize}, create=${checks.createButtonFontSize}`,
    );
  }
  const forbiddenKanbanBadgeBackgrounds = new Set([
    'rgb(255, 77, 79)',
    'rgb(245, 34, 45)',
    'rgba(255, 77, 79, 1)',
    'rgba(245, 34, 45, 1)',
  ]);
  const redKanbanBadge = checks.kanban?.badgeBackgrounds?.find((background) => forbiddenKanbanBadgeBackgrounds.has(background));
  if (redKanbanBadge) {
    failures.push(`kanban badge still uses AntD red background: ${redKanbanBadge}`);
  }
  if (checks.kanban?.headerCount > 0 && checks.kanban.headersUsingTopSwitchAsset > 0) {
    failures.push(`kanban headers still reuse top view switch outline: count=${checks.kanban.headersUsingTopSwitchAsset}`);
  }
  if (checks.kanban?.headerCount > 0 && checks.kanban.translucentHeaderCount !== checks.kanban.headerCount) {
    failures.push(`kanban headers must use translucent material: ${checks.kanban.translucentHeaderCount}/${checks.kanban.headerCount}`);
  }
  if (
    checks.kanban?.taskCardCount > 0
    && (
      checks.kanban.firstTaskCardBorderRadius === null
      || checks.kanban.firstTaskCardBorderRadius > 9
      || !String(checks.kanban.firstTaskCardBackground ?? '').includes('linear-gradient')
      || !String(checks.kanban.firstTaskCardBoxShadow ?? '').includes('inset')
    )
  ) {
    failures.push(
      `kanban task card lost terracotta material: count=${checks.kanban.taskCardCount}, radius=${checks.kanban.firstTaskCardBorderRadius}, background=${checks.kanban.firstTaskCardBackground}, shadow=${checks.kanban.firstTaskCardBoxShadow}`,
    );
  }
  if (
    checks.kanban?.taskCardCount > 0
    && (
      checks.kanban.sharedCardCount !== checks.kanban.taskCardCount
      || checks.kanban.sharedCardKind !== 'kanban'
    )
  ) {
    failures.push(
      `kanban tasks must use the shared draggable card: shared=${checks.kanban.sharedCardCount}, total=${checks.kanban.taskCardCount}, kind=${checks.kanban.sharedCardKind}`,
    );
  }
  if (
    checks.kanban?.taskCardCount > 0
    && (
      !checks.kanban.sharedHandleExists
      || checks.kanban.sharedHandleTagName === 'BUTTON'
      || checks.kanban.sharedHandleRole !== 'button'
      || checks.kanban.sharedHandleTabIndex !== '0'
      || checks.kanban.sharedHandleContainsButton
      || checks.kanban.sharedActionsInsideHandle
    )
  ) {
    failures.push(
      `kanban drag handle must be isolated from action buttons: handle=${checks.kanban.sharedHandleExists}, tag=${checks.kanban.sharedHandleTagName}, role=${checks.kanban.sharedHandleRole}, tabIndex=${checks.kanban.sharedHandleTabIndex}, containsButton=${checks.kanban.sharedHandleContainsButton}, actionsInside=${checks.kanban.sharedActionsInsideHandle}`,
    );
  }
  if (
    checks.kanban?.headerCount > 0
    && (
      checks.kanban.clonePortalDroppableCount !== checks.kanban.headerCount
      || checks.kanban.ignoreContainerClippingCount !== checks.kanban.headerCount
    )
  ) {
    failures.push(
      `kanban droppables must expose body portal clone and ignore clipping contracts: clone=${checks.kanban.clonePortalDroppableCount}/${checks.kanban.headerCount}, ignore=${checks.kanban.ignoreContainerClippingCount}/${checks.kanban.headerCount}`,
    );
  }
  if (String(checks.kanban?.firstTaskCardContain ?? '').includes('paint') || String(checks.kanban?.firstTaskCardContain ?? '').includes('layout')) {
    failures.push(`kanban draggable card must not use paint/layout containment: contain=${checks.kanban?.firstTaskCardContain}`);
  }
  if (
    checks.quadrant?.taskCount > 0
    && (
      checks.quadrant.firstTaskBorderRadius === null
      || checks.quadrant.firstTaskBorderRadius > 9
      || !String(checks.quadrant.firstTaskBackground ?? '').includes('linear-gradient')
      || !String(checks.quadrant.firstTaskBoxShadow ?? '').includes('inset')
    )
  ) {
    failures.push(
      `quadrant task card lost terracotta material: count=${checks.quadrant.taskCount}, radius=${checks.quadrant.firstTaskBorderRadius}, background=${checks.quadrant.firstTaskBackground}, shadow=${checks.quadrant.firstTaskBoxShadow}`,
    );
  }
  if (checks.quadrant?.headerCount > 0 && checks.quadrant.translucentHeaderCount !== checks.quadrant.headerCount) {
    failures.push(`quadrant headers must use translucent material: ${checks.quadrant.translucentHeaderCount}/${checks.quadrant.headerCount}`);
  }
  if ((checks.quadrant?.materialHeaderCount ?? 0) > 0) {
    failures.push(`quadrant headers still use yellow material header: count=${checks.quadrant.materialHeaderCount}`);
  }
  if (
    checks.quadrant?.taskCount > 0
    && (
      checks.quadrant.sharedCardCount !== checks.quadrant.taskCount
      || checks.quadrant.sharedCardKind !== 'quadrant'
    )
  ) {
    failures.push(
      `quadrant tasks must use the shared draggable card: shared=${checks.quadrant.sharedCardCount}, total=${checks.quadrant.taskCount}, kind=${checks.quadrant.sharedCardKind}`,
    );
  }
  if (checks.quadrant?.taskCount > 0 && (!checks.quadrant.hasTaskMainHandle || checks.quadrant.actionsInsideMainHandle)) {
    failures.push(
      `quadrant drag handle must be isolated from action buttons: handle=${checks.quadrant.hasTaskMainHandle}, actionsInside=${checks.quadrant.actionsInsideMainHandle}`,
    );
  }
  if (
    checks.quadrant?.taskCount > 0
    && (
      checks.quadrant.taskMainTagName === 'BUTTON'
      || checks.quadrant.taskMainRole !== 'button'
      || checks.quadrant.taskMainTabIndex !== '0'
      || checks.quadrant.taskMainContainsButton
    )
  ) {
    failures.push(
      `quadrant drag handle must be a non-interactive accessible handle: tag=${checks.quadrant.taskMainTagName}, role=${checks.quadrant.taskMainRole}, tabIndex=${checks.quadrant.taskMainTabIndex}, containsButton=${checks.quadrant.taskMainContainsButton}`,
    );
  }
  if ((checks.quadrant?.taskViewButtonCount ?? 0) > 0) {
    failures.push(`quadrant task view sliver must not be rendered: count=${checks.quadrant.taskViewButtonCount}, tag=${checks.quadrant.taskViewTagName}`);
  }
  if (
    checks.quadrant?.headerCount > 0
    && (
      checks.quadrant.clonePortalDroppableCount !== checks.quadrant.headerCount
      || checks.quadrant.ignoreContainerClippingCount !== checks.quadrant.headerCount
    )
  ) {
    failures.push(
      `quadrant droppables must expose body portal clone and ignore clipping contracts: clone=${checks.quadrant.clonePortalDroppableCount}/${checks.quadrant.headerCount}, ignore=${checks.quadrant.ignoreContainerClippingCount}/${checks.quadrant.headerCount}`,
    );
  }
  if (String(checks.quadrant?.firstTaskContain ?? '').includes('paint') || String(checks.quadrant?.firstTaskContain ?? '').includes('layout')) {
    failures.push(`quadrant draggable card must not use paint/layout containment: contain=${checks.quadrant?.firstTaskContain}`);
  }
  if (!checks.calendar?.hasScroll || !checks.calendar.scrollHasTransientClass) {
    failures.push('calendar scroll container must exist and use transient scrollbar');
  }
  if (checks.calendar?.scrollHasFadeClass || String(checks.calendar?.scrollMaskImage ?? '').includes('gradient')) {
    failures.push(`calendar top scroll container must not fade the sticky header: class=${checks.calendar?.scrollHasFadeClass}, mask=${checks.calendar?.scrollMaskImage}`);
  }
  if (!checks.calendar?.headerIsTranslucent || checks.calendar.headerPosition !== 'sticky') {
    failures.push(`calendar header must be translucent and sticky: translucent=${checks.calendar?.headerIsTranslucent}, position=${checks.calendar?.headerPosition}`);
  }
  if (!String(checks.calendar?.bodyMaskImage ?? '').includes('gradient')) {
    failures.push(`calendar body should keep a content fade without fading header: mask=${checks.calendar?.bodyMaskImage}`);
  }
  if (!checks.progress?.hasView) {
    failures.push('progress view did not render during QA');
  } else {
    if (
      viewport.width >= 1180
      && (
        checks.progress.numericColumnCount < 2
        || !checks.progress.recordsRightOfProjects
        || checks.progress.firstColumnWidth === null
        || checks.progress.secondColumnWidth === null
        || checks.progress.firstColumnWidth <= checks.progress.secondColumnWidth
      )
    ) {
      failures.push(
        `progress view must stay left-wide/right-narrow on desktop: columns=${checks.progress.gridTemplateColumns}, recordsRight=${checks.progress.recordsRightOfProjects}`,
      );
    }
    if (!checks.progress.projectsHasTransientClass || !checks.progress.recordsHasTransientClass) {
      failures.push('progress view project and record scroll containers must both use transient scrollbars');
    }
    if (checks.progress.rootHasFadeClass || String(checks.progress.rootMaskImage ?? '').includes('gradient')) {
      failures.push(`progress root must not carry overall fade: class=${checks.progress.rootHasFadeClass}, mask=${checks.progress.rootMaskImage}`);
    }
    if (!checks.progress.projectsHasFadeClass || !checks.progress.recordsHasFadeClass) {
      failures.push(
        `progress inner columns must keep fade classes: projects=${checks.progress.projectsHasFadeClass}, records=${checks.progress.recordsHasFadeClass}`,
      );
    }
    if (
      checks.progress.recordHeadingText !== '记录流'
      || !checks.progress.recordHeadingExists
      || checks.progress.recordHeadingInsideScroll
    ) {
      failures.push(
        `progress record heading must stay outside record scroll: exists=${checks.progress.recordHeadingExists}, text=${checks.progress.recordHeadingText}, class=${checks.progress.recordHeadingClassName}, insideScroll=${checks.progress.recordHeadingInsideScroll}`,
      );
    }
    if (checks.progress.recordHeadingPosition && checks.progress.recordHeadingPosition !== 'sticky') {
      failures.push(`progress record heading should be sticky when computed style is available: position=${checks.progress.recordHeadingPosition}`);
    }
  }
  if (
    checks.workspaceBackdropLayer?.beforeContent === 'none'
    || !String(checks.workspaceBackdropLayer?.beforeBackground ?? '').includes('gradient')
    || !String(checks.workspaceBackdropLayer?.beforeBackdropFilter ?? '').includes('blur')
  ) {
    failures.push(
      `workspace gap must have continuous translucent blurred base: ${JSON.stringify(checks.workspaceBackdropLayer)}`,
    );
  }
  if (
    checks.sceneBackgroundSource !== 'app-shared-greenhouse'
    || checks.sceneBackgroundAsset !== 'daily-summary-garden/garden-ground.png'
  ) {
    failures.push(
      `task manager scene must use the App shared greenhouse background contract: source=${checks.sceneBackgroundSource}, asset=${checks.sceneBackgroundAsset}`,
    );
  }
  if (String(checks.sceneBackgroundImage ?? '').includes('mq4ok10q-778imjt')) {
    failures.push(`task manager scene still paints the legacy page background: ${checks.sceneBackgroundImage}`);
  }
  if (
    !checks.hasSharedGreenhouseBackground
    || checks.sharedViewportBackgroundAsset !== 'daily-summary-garden/garden-ground.png'
    || !String(checks.sharedViewportBackgroundImage ?? '').includes('garden-ground')
  ) {
    failures.push(
      `shared greenhouse viewport background is missing or invalid: has=${checks.hasSharedGreenhouseBackground}, asset=${checks.sharedViewportBackgroundAsset}, image=${checks.sharedViewportBackgroundImage}`,
    );
  }
  if (checks.sceneOverflowX !== 'hidden' || checks.sceneOverflowY !== 'hidden') {
    failures.push(`scene overflow must be hidden, got x=${checks.sceneOverflowX}, y=${checks.sceneOverflowY}`);
  }
  if (checks.stageOverflowX !== 'hidden' || checks.stageOverflowY !== 'hidden') {
    failures.push(`stage overflow must be hidden, got x=${checks.stageOverflowX}, y=${checks.stageOverflowY}`);
  }
  if (checks.workspaceOverflowX !== 'hidden' || checks.workspaceOverflowY !== 'hidden') {
    failures.push(`workspace overflow must be hidden, got x=${checks.workspaceOverflowX}, y=${checks.workspaceOverflowY}`);
  }
  if (checks.documentScrollHeight > checks.documentClientHeight + 1) {
    failures.push(`document has unexpected vertical overflow: ${checks.documentScrollHeight}/${checks.documentClientHeight}`);
  }
  if (checks.documentScrollWidth > checks.documentClientWidth + 1) {
    failures.push(`document has unexpected horizontal overflow: ${checks.documentScrollWidth}/${checks.documentClientWidth}`);
  }
  if (!checks.workspaceRect || checks.workspaceRect.height < 560) {
    failures.push(`workspace height is too small: ${checks.workspaceRect?.height ?? 'missing'}`);
  }

  const bottomGap = checks.workspaceRect ? viewport.height - checks.workspaceRect.bottom : null;
  const bottomRange = { min: 108, max: 172 };
  if (bottomGap === null || bottomGap < bottomRange.min || bottomGap > bottomRange.max) {
    failures.push(
      `workspace bottom gap is outside greenhouse range: gap=${bottomGap}, range=${bottomRange.min}-${bottomRange.max}`,
    );
  }
  if (checks.toolbarOverflowsWidth) failures.push('toolbar overflows workspace width');
  if (checks.toolbarScrolls) failures.push('toolbar unexpectedly scrolls');
  if (checks.unexpectedScrollNodes.length > 0) {
    failures.push(`unexpected scrolling nodes: ${checks.unexpectedScrollNodes.map((item) => item.testId || item.className).join(', ')}`);
  }
  const scrollbarsWithReservedSpace = checks.allowedScrollNodes.filter((item) => item.reservedWidth > 1 || item.reservedHeight > 1);
  if (scrollbarsWithReservedSpace.length > 0) {
    failures.push(`task manager scrollbars reserve layout space: ${JSON.stringify(scrollbarsWithReservedSpace)}`);
  }
  const scrollbarsWithTracks = checks.allowedScrollNodes.filter((item) => (
    !['rgba(0, 0, 0, 0)', 'transparent'].includes(item.webkitTrackBackground)
    || !['rgba(0, 0, 0, 0)', 'transparent'].includes(item.webkitCornerBackground)
  ));
  if (scrollbarsWithTracks.length > 0) {
    failures.push(`task manager scrollbars expose track/corner backgrounds: ${JSON.stringify(scrollbarsWithTracks)}`);
  }
  const verticalScrollsWithoutFeather = checks.allowedScrollNodes.filter((item) => (
    item.verticalOverflow
    && !item.horizontalOverflow
    && item.testId !== 'task-manager-calendar-scroll'
    && !item.className.includes('task-manager-scroll-fade-y')
    && !String(item.maskImage ?? '').includes('linear-gradient')
  ));
  if (verticalScrollsWithoutFeather.length > 0) {
    failures.push(`task manager vertical scroll containers lack edge feathering: ${JSON.stringify(verticalScrollsWithoutFeather)}`);
  }
  const shellScroll = checks.shellScrollDetails.find((item) => item.verticalOverflow || item.horizontalOverflow);
  if (shellScroll) {
    failures.push(`non-scroll shell has overflow: ${shellScroll.testId}`);
  }
  if (!checks.table.hasScroll || !checks.table.scrollHasTransientClass) {
    failures.push('table scroll container is missing or does not use transient scrollbars');
  }
  if (
    !checks.table.hasHeaderViewport
    || !checks.table.headerViewportContainsHeader
    || checks.table.headerInsideBodyScroll
  ) {
    failures.push(
      `table header must be outside body scroll fade: hasViewport=${checks.table.hasHeaderViewport}, contains=${checks.table.headerViewportContainsHeader}, insideBody=${checks.table.headerInsideBodyScroll}`,
    );
  }
  if (!checks.usesAntTable && checks.table.hasStickyHolder) {
    failures.push('legacy AntD sticky header holder is still rendered');
  }
  if (!checks.usesAntTable && checks.table.headerBottomToBodyTopDelta !== 0) {
    failures.push(`custom table header bottom must align with body scroll top: delta=${checks.table.headerBottomToBodyTopDelta}`);
  }
  if (
    checks.table.headerCellCount > 0
    && checks.table.bodyCellCount > 0
    && checks.table.maxColumnWidthDelta > 2
  ) {
    failures.push(`table header/body column width delta is ${checks.table.maxColumnWidthDelta}`);
  }
  if (!checks.gantt.hasScroll || !checks.gantt.scrollHasTransientClass) {
    failures.push('gantt scroll container is missing or does not use transient scrollbars');
  }
  if (!checks.gantt.hasHeaderLabel || !checks.gantt.hasResizeHandle) {
    failures.push('gantt left task column or resize handle is missing');
  }
  if (checks.gantt.resizeHandleRole !== 'separator' || checks.gantt.resizeHandleLabel !== '调整任务列宽') {
    failures.push(
      `gantt resize handle accessibility changed: role=${checks.gantt.resizeHandleRole}, label=${checks.gantt.resizeHandleLabel}`,
    );
  }
  if (!checks.gantt.headerAndTimelineShareMaterial || checks.gantt.materialNodeCount < 2) {
    failures.push(`gantt header material contract failed: materialCount=${checks.gantt.materialNodeCount}`);
  }
  if (checks.gantt.weekendNodeCount < 2) failures.push('gantt weekend columns are missing');
  if (checks.gantt.todayNodeCount < 2) failures.push('gantt today marker is missing');
  if (checks.gantt.rowCount < 1) failures.push('gantt fixture did not render task rows');
  if (checks.gantt.headerDayCount !== 32 || checks.gantt.visibleDayCount !== 32) {
    failures.push(`gantt default range must render 32 day columns: header=${checks.gantt.headerDayCount}, data=${checks.gantt.visibleDayCount}`);
  }
  if (!checks.gantt.hasForwardTenButton) {
    failures.push('gantt forward control must be labelled 后10天');
  }
  if (checks.gantt.controlsTopGap === null || checks.gantt.controlsTopGap < 10) {
    failures.push(`gantt controls are too close to the card top: gap=${checks.gantt.controlsTopGap}`);
  }
  if (checks.gantt.hasEmptyGridNote || checks.gantt.hasEmptyGridText) {
    failures.push('gantt empty range must keep the grid without rendering the current-range empty hint');
  }

  if (failures.length > 0) {
    throw new Error(`Task manager visual QA failed at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const collectStatisticsChecks = async (page) => page.evaluate(async () => {
  const rectFor = (node) => {
    const rect = node?.getBoundingClientRect();
    return rect
      ? {
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      : null;
  };
  const overflowFor = (node) => {
    if (!node) return null;
    const style = window.getComputedStyle(node);
    return {
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    };
  };

  const sharedBackground = document.querySelector('[data-testid="lm-shared-greenhouse-background"]');
  const scene = document.querySelector('[data-testid="statistics-figma-scene"]');
  const workspace = document.querySelector('[data-testid="statistics-workspace"]');
  const topbar = document.querySelector('[data-testid="statistics-topbar"]');
  const categoryNav = document.querySelector('[data-testid="statistics-category-nav"]');
  const stage = document.querySelector('[data-testid="statistics-horizontal-stage"]');
  const track = document.querySelector('.statistics-stage__track');
  const pager = document.querySelector('[data-testid="statistics-section-pager"]');
  const exportButton = document.querySelector('[data-testid="statistics-export-button"]');
  const rangeTabs = document.querySelector('.statistics-range-tabs');
  const rangePicker = document.querySelector('.statistics-range-picker');
  const sceneStyle = scene ? window.getComputedStyle(scene) : null;
  const sharedBackgroundStyle = sharedBackground ? window.getComputedStyle(sharedBackground) : null;
  const workspaceStyle = workspace ? window.getComputedStyle(workspace) : null;
  const topbarStyle = topbar ? window.getComputedStyle(topbar) : null;
  const topbarRange = document.querySelector('.statistics-topbar__range');
  const topbarRangeStyle = topbarRange ? window.getComputedStyle(topbarRange) : null;
  const summaryFloorBand = document.querySelector('[data-summary-floor-asset="mq4ojjn5-zqx2td3.png"]');
  const summaryFloor = summaryFloorBand?.querySelector('.statistics-summary-band__floor') ?? null;
  const oldMainScroll = document.querySelector('[data-testid="statistics-scroll-container"]');
  const parsePx = (value) => {
    const parsed = Number.parseFloat(value ?? '');
    return Number.isFinite(parsed) ? parsed : null;
  };
  const stylePx = (node, property) => {
    if (!node) return null;
    return parsePx(window.getComputedStyle(node)[property]);
  };
  const materialSnapshotFor = (node) => {
    if (!node) {
      return {
        backgroundImage: '',
        backdropFilter: '',
      };
    }
    const style = window.getComputedStyle(node);
    return {
      backgroundImage: style.backgroundImage ?? '',
      backdropFilter: style.backdropFilter ?? style.webkitBackdropFilter ?? '',
    };
  };
  const firstMetricCard = document.querySelector('.statistics-metric-card');
  const firstMetricInner = document.querySelector('.statistics-metric-card__inner');
  const firstMetricTitle = document.querySelector('.statistics-metric-card p');
  const firstMetricIcon = document.querySelector('.statistics-metric-card__value img');
  const firstMetricValue = document.querySelector('.statistics-metric-card__value strong');
  const firstMetricUnit = document.querySelector('.statistics-metric-card__value span');
  const summaryBand = summaryFloorBand ?? document.querySelector('.statistics-summary-band');
  const summaryFloorStyle = summaryFloor ? window.getComputedStyle(summaryFloor) : null;
  const firstChartCard = document.querySelector('.statistics-chart-card');
  const firstChartInner = document.querySelector('.statistics-chart-card__inner');
  const firstChartDecor = document.querySelector('.statistics-chart-card__decor');
  const firstArrow = document.querySelector('.statistics-stage__arrow');
  const firstArrowStyle = firstArrow ? window.getComputedStyle(firstArrow) : null;
  const firstMetricCardMaterial = materialSnapshotFor(firstMetricCard);
  const firstChartCardMaterial = materialSnapshotFor(firstChartCard);
  const summaryBandMaterial = materialSnapshotFor(summaryBand);
  const chartPlotStyle = document.querySelector('.statistics-chart-card__plot')
    ? window.getComputedStyle(document.querySelector('.statistics-chart-card__plot'))
    : null;
  const projectRowStyle = document.querySelector('.statistics-project-row')
    ? window.getComputedStyle(document.querySelector('.statistics-project-row'))
    : null;
  const recordRowStyle = document.querySelector('.statistics-record-row')
    ? window.getComputedStyle(document.querySelector('.statistics-record-row'))
    : null;
  const factorRowStyle = document.querySelector('.statistics-factor-row')
    ? window.getComputedStyle(document.querySelector('.statistics-factor-row'))
    : null;
  const heatmapCellStyle = document.querySelector('.statistics-heatmap-grid span')
    ? window.getComputedStyle(document.querySelector('.statistics-heatmap-grid span'))
    : null;
  const contentBackgroundImages = [
    chartPlotStyle?.backgroundImage ?? '',
    projectRowStyle?.backgroundImage ?? '',
    recordRowStyle?.backgroundImage ?? '',
    factorRowStyle?.backgroundImage ?? '',
    heatmapCellStyle?.backgroundImage ?? '',
  ];
  const contentBackdropFilters = [
    chartPlotStyle?.backdropFilter ?? chartPlotStyle?.webkitBackdropFilter ?? '',
    projectRowStyle?.backdropFilter ?? projectRowStyle?.webkitBackdropFilter ?? '',
    recordRowStyle?.backdropFilter ?? recordRowStyle?.webkitBackdropFilter ?? '',
    factorRowStyle?.backdropFilter ?? factorRowStyle?.webkitBackdropFilter ?? '',
    heatmapCellStyle?.backdropFilter ?? heatmapCellStyle?.webkitBackdropFilter ?? '',
  ];
  const initialVisualChecks = {
    firstMetricCardOverflow: firstMetricCard ? window.getComputedStyle(firstMetricCard).overflow : null,
    firstMetricInnerOverflow: firstMetricInner ? window.getComputedStyle(firstMetricInner).overflow : null,
    metricTitleFontSize: stylePx(firstMetricTitle, 'fontSize'),
    metricIconWidth: firstMetricIcon ? Math.round(firstMetricIcon.getBoundingClientRect().width) : null,
    metricValueFontSize: stylePx(firstMetricValue, 'fontSize'),
    metricUnitFontSize: stylePx(firstMetricUnit, 'fontSize'),
    summaryBandHeight: summaryBand ? Math.round(summaryBand.getBoundingClientRect().height) : null,
    summaryFloorObjectFit: summaryFloorStyle?.objectFit ?? null,
    summaryFloorWidth: summaryFloor ? Math.round(summaryFloor.getBoundingClientRect().width) : null,
    summaryFloorHeight: summaryFloor ? Math.round(summaryFloor.getBoundingClientRect().height) : null,
    firstChartCardOverflow: firstChartCard ? window.getComputedStyle(firstChartCard).overflow : null,
    firstChartInnerOverflow: firstChartInner ? window.getComputedStyle(firstChartInner).overflow : null,
    firstChartDecorZIndex: firstChartDecor ? parsePx(window.getComputedStyle(firstChartDecor).zIndex) : null,
    firstChartDecorExtendsOutsideInner: Boolean(
      firstChartDecor
      && firstChartInner
      && (
        firstChartDecor.getBoundingClientRect().right > firstChartInner.getBoundingClientRect().right
        || firstChartDecor.getBoundingClientRect().top < firstChartInner.getBoundingClientRect().top
        || firstChartDecor.getBoundingClientRect().bottom > firstChartInner.getBoundingClientRect().bottom
      )
    ),
    summaryPlantAboveBand: Boolean(
      document.querySelector('.statistics-summary-band__plant')
      && document.querySelector('.statistics-summary-band')
      && document.querySelector('.statistics-summary-band__plant').getBoundingClientRect().top
        < document.querySelector('.statistics-summary-band').getBoundingClientRect().top
    ),
    summaryPlantAboveWorkspace: Boolean(
      document.querySelector('.statistics-summary-band__plant')
      && workspace
      && document.querySelector('.statistics-summary-band__plant').getBoundingClientRect().top
        >= workspace.getBoundingClientRect().top - 1
    ),
    arrowTransition: firstArrowStyle?.transitionProperty ?? null,
    arrowBoxShadow: firstArrowStyle?.boxShadow ?? null,
  };
  const categoryButtons = [...document.querySelectorAll('.statistics-category-nav button')].map((button) => ({
    text: button.textContent?.trim() ?? '',
    label: button.getAttribute('aria-label') ?? '',
    imageCount: button.querySelectorAll('img').length,
    assetName: button.querySelector('img')?.getAttribute('data-asset-name') ?? null,
    isActive: button.classList.contains('is-active'),
    activeIconFilter: button.classList.contains('is-active') && button.querySelector('img')
      ? window.getComputedStyle(button.querySelector('img')).filter
      : null,
  }));
  const rangeThumb = document.querySelector('.statistics-range-tabs__thumb');
  const initialRangePickerWidth = rangePicker ? Math.round(rangePicker.getBoundingClientRect().width) : null;
  const rangeButtons = [...document.querySelectorAll('.statistics-range-tabs button')];
  const rangeWidthSamples = [];
  const getRangePickerSnapshot = () => {
    const currentRangePicker = document.querySelector('.statistics-range-picker');
    const inputValues = [...(currentRangePicker?.querySelectorAll('input') ?? [])]
      .map((input) => input.value.trim())
      .filter(Boolean);
    const labelNodes = [...(currentRangePicker?.querySelectorAll('[data-testid="statistics-range-label"]') ?? [])];
    const text = currentRangePicker?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const displayText = [text, ...inputValues].filter(Boolean).join(' ');
    return {
      text,
      displayText,
      inputValue: inputValues.join(' ~ '),
      labelCount: labelNodes.length,
      textClipped: Boolean(
        currentRangePicker
        && (
          currentRangePicker.scrollWidth > currentRangePicker.clientWidth + 1
          || [...currentRangePicker.querySelectorAll('input, [data-testid="statistics-range-label"]')]
            .some((node) => node.scrollWidth > node.clientWidth + 1)
        )
      ),
    };
  };
  for (const button of rangeButtons) {
    if (button instanceof HTMLElement) {
      button.click();
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      const pickerSnapshot = getRangePickerSnapshot();
      rangeWidthSamples.push({
        text: button.textContent?.trim() ?? '',
        pickerWidth: rangePicker ? Math.round(rangePicker.getBoundingClientRect().width) : null,
        topbarScrollDelta: topbar ? Math.round(topbar.scrollWidth - topbar.clientWidth) : null,
        rangePickerText: pickerSnapshot.text,
        rangePickerDisplayText: pickerSnapshot.displayText,
        rangePickerInputValue: pickerSnapshot.inputValue,
        rangePickerLabelCount: pickerSnapshot.labelCount,
        rangePickerTextClipped: pickerSnapshot.textClipped,
      });
    }
  }
  const projectButton = [...document.querySelectorAll('.statistics-category-nav button')]
    .find((button) => button.getAttribute('aria-label') === '进度追踪');
  if (projectButton instanceof HTMLElement) {
    projectButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 260));
  }
  const progressDetailDot = [...document.querySelectorAll('[data-testid="statistics-section-pager"] button')]
    .find((button) => button.getAttribute('aria-label') === '分页：进度追踪第 2 屏');
  if (progressDetailDot instanceof HTMLElement) {
    progressDetailDot.click();
    await new Promise((resolve) => window.setTimeout(resolve, 260));
  }
  const projectList = document.querySelector('[data-testid="statistics-project-list-scroll"]');
  const progressRecords = document.querySelector('[data-testid="statistics-progress-records-scroll"]');

  return {
    hasSharedGreenhouseBackground: Boolean(sharedBackground),
    sharedBackgroundAsset: sharedBackground?.getAttribute('data-background-asset') ?? null,
    sharedBackgroundImage: sharedBackgroundStyle?.backgroundImage ?? '',
    hasScene: Boolean(scene),
    hasWorkspace: Boolean(workspace),
    hasTopbar: Boolean(topbar),
    hasCategoryNav: Boolean(categoryNav),
    hasStage: Boolean(stage),
    hasTrack: Boolean(track),
    hasPager: Boolean(pager),
    hasSummaryFloor: Boolean(summaryFloor),
    hasOldMainScroll: Boolean(oldMainScroll),
    categoryNavParentIsTopbar: Boolean(categoryNav && topbar && categoryNav.parentElement === topbar),
    rangeThumbExists: Boolean(rangeThumb),
    rangeThumbTransition: rangeThumb ? window.getComputedStyle(rangeThumb).transitionProperty : null,
    rangeIndexVar: rangeTabs ? window.getComputedStyle(rangeTabs).getPropertyValue('--statistics-range-index').trim() : null,
    rangeCountVar: rangeTabs ? window.getComputedStyle(rangeTabs).getPropertyValue('--statistics-range-count').trim() : null,
    initialRangePickerWidth,
    rangeWidthSamples,
    topbarScrollDelta: topbar ? Math.round(topbar.scrollWidth - topbar.clientWidth) : null,
    topbarOverflowX: topbarStyle?.overflowX ?? null,
    topbarOverflowY: topbarStyle?.overflowY ?? null,
    topbarRangeOverflowX: topbarRangeStyle?.overflowX ?? null,
    topbarRangeOverflowY: topbarRangeStyle?.overflowY ?? null,
    categoryThumbExists: Boolean(categoryNav?.querySelector('.statistics-category-nav__thumb')),
    categoryThumbTransition: categoryNav
      ? window.getComputedStyle(categoryNav.querySelector('.statistics-category-nav__thumb') ?? categoryNav).transitionProperty
      : null,
    categoryIndexVar: categoryNav ? window.getComputedStyle(categoryNav).getPropertyValue('--statistics-category-index').trim() : null,
    categoryCountVar: categoryNav ? window.getComputedStyle(categoryNav).getPropertyValue('--statistics-category-count').trim() : null,
    sceneBackgroundSource: scene?.getAttribute('data-background-source') ?? null,
    sceneBackgroundAsset: scene?.getAttribute('data-background-asset') ?? null,
    sceneBackgroundImage: sceneStyle?.backgroundImage ?? '',
    workspaceBottomGap: workspace ? Math.round(window.innerHeight - workspace.getBoundingClientRect().bottom) : null,
    workspaceBackgroundImage: workspaceStyle?.backgroundImage ?? '',
    workspaceBackdropFilter: workspaceStyle?.backdropFilter ?? workspaceStyle?.webkitBackdropFilter ?? '',
    topbarBackgroundImage: topbarStyle?.backgroundImage ?? '',
    topbarBackdropFilter: topbarStyle?.backdropFilter ?? topbarStyle?.webkitBackdropFilter ?? '',
    firstMetricCardBackgroundImage: firstMetricCardMaterial.backgroundImage,
    firstMetricCardBackdropFilter: firstMetricCardMaterial.backdropFilter,
    firstChartCardBackgroundImage: firstChartCardMaterial.backgroundImage,
    firstChartCardBackdropFilter: firstChartCardMaterial.backdropFilter,
    summaryBandBackgroundImage: summaryBandMaterial.backgroundImage,
    summaryBandBackdropFilter: summaryBandMaterial.backdropFilter,
    contentBackgroundImages,
    contentBackdropFilters,
    sceneOverflow: overflowFor(scene),
    workspaceOverflow: overflowFor(workspace),
    stageOverflow: overflowFor(stage),
    ...initialVisualChecks,
    topbarRect: rectFor(topbar),
    workspaceRect: rectFor(workspace),
    topbarOverflows: Boolean(
      topbar
      && workspace
      && topbar.getBoundingClientRect().right > workspace.getBoundingClientRect().right + 1
    ),
    exportButtonText: exportButton?.textContent?.trim() ?? '',
    exportButtonImageCount: exportButton?.querySelectorAll('img').length ?? 0,
    exportButtonAssetName: exportButton?.querySelector('img')?.getAttribute('data-asset-name') ?? null,
    categoryButtons,
    activeCategory: stage?.getAttribute('data-active-category') ?? null,
    pagerText: pager?.textContent?.replace(/\s+/g, '') ?? '',
    pagerDotCount: pager?.querySelectorAll('button').length ?? 0,
    projectListHasTransient: projectList?.classList.contains('transient-scrollbars') ?? false,
    progressRecordsHasTransient: progressRecords?.classList.contains('transient-scrollbars') ?? false,
    documentScrollHeight: document.documentElement.scrollHeight,
    documentClientHeight: document.documentElement.clientHeight,
    documentScrollWidth: document.documentElement.scrollWidth,
    documentClientWidth: document.documentElement.clientWidth,
  };
});

const assertStatisticsChecks = (checks, viewport) => {
  const failures = [];
  const hasCondensationTexture = (value) => String(value ?? '').includes('condensation-');
  const hasBackdropBlur = (value) => {
    const normalized = String(value ?? '');
    return normalized !== '' && normalized !== 'none' && normalized.includes('blur');
  };
  const expectedStoneGap = viewport.height <= 900
    ? Math.min(134, Math.max(112, viewport.height * 0.13))
    : Math.min(168, Math.max(124, viewport.height * 0.145));
  if (!checks.hasScene) failures.push('missing statistics scene');
  if (!checks.hasWorkspace) failures.push('missing statistics workspace');
  if (!checks.hasTopbar) failures.push('missing statistics topbar');
  if (!checks.hasCategoryNav) failures.push('missing statistics category nav');
  if (!checks.hasStage || !checks.hasTrack) failures.push('missing statistics horizontal stage');
  if (!checks.hasPager) failures.push('missing statistics section pager');
  if (!checks.hasSummaryFloor) failures.push('missing Figma wooden summary shelf asset');
  if (checks.hasOldMainScroll) failures.push('old main statistics scroll container is still rendered');
  if (!checks.hasSharedGreenhouseBackground || checks.sharedBackgroundAsset !== 'daily-summary-garden/garden-ground.png') {
    failures.push(`statistics shared greenhouse background missing or wrong: exists=${checks.hasSharedGreenhouseBackground}, asset=${checks.sharedBackgroundAsset}`);
  }
  if (!String(checks.sharedBackgroundImage ?? '').includes('garden-ground')) {
    failures.push(`statistics shared background image does not use garden-ground: ${checks.sharedBackgroundImage}`);
  }
  if (checks.sceneBackgroundSource !== 'app-shared-greenhouse' || checks.sceneBackgroundAsset !== 'daily-summary-garden/garden-ground.png') {
    failures.push(`statistics scene shared background declaration changed: source=${checks.sceneBackgroundSource}, asset=${checks.sceneBackgroundAsset}`);
  }
  if (String(checks.sceneBackgroundImage ?? '').includes('mq4ojjn5-s4j7p12')) {
    failures.push(`statistics scene still paints old full-page background: ${checks.sceneBackgroundImage}`);
  }
  if (checks.workspaceBottomGap === null || Math.abs(checks.workspaceBottomGap - expectedStoneGap) > 6) {
    failures.push(`statistics workspace bottom gap must align with shared stone edge: gap=${checks.workspaceBottomGap}, expected=${Math.round(expectedStoneGap)}`);
  }
  if (!hasCondensationTexture(checks.workspaceBackgroundImage) || !hasBackdropBlur(checks.workspaceBackdropFilter)) {
    failures.push(`statistics workspace lacks greenhouse glass material: background=${checks.workspaceBackgroundImage}, backdrop=${checks.workspaceBackdropFilter}`);
  }
  if (!hasCondensationTexture(checks.topbarBackgroundImage) || !hasBackdropBlur(checks.topbarBackdropFilter)) {
    failures.push(`statistics topbar lacks greenhouse glass material: background=${checks.topbarBackgroundImage}, backdrop=${checks.topbarBackdropFilter}`);
  }
  if (!hasCondensationTexture(checks.firstMetricCardBackgroundImage) || !hasBackdropBlur(checks.firstMetricCardBackdropFilter)) {
    failures.push(`statistics metric card shell lacks greenhouse glass: background=${checks.firstMetricCardBackgroundImage}, backdrop=${checks.firstMetricCardBackdropFilter}`);
  }
  if (!hasCondensationTexture(checks.firstChartCardBackgroundImage) || !hasBackdropBlur(checks.firstChartCardBackdropFilter)) {
    failures.push(`statistics chart card shell lacks greenhouse glass: background=${checks.firstChartCardBackgroundImage}, backdrop=${checks.firstChartCardBackdropFilter}`);
  }
  if (!hasCondensationTexture(checks.summaryBandBackgroundImage) || !hasBackdropBlur(checks.summaryBandBackdropFilter)) {
    failures.push(`statistics summary band lacks greenhouse glass: background=${checks.summaryBandBackgroundImage}, backdrop=${checks.summaryBandBackdropFilter}`);
  }
  const glassedContentBackground = (checks.contentBackgroundImages ?? []).find((value) => hasCondensationTexture(value));
  if (glassedContentBackground) {
    failures.push(`statistics content block should not use condensation texture: ${glassedContentBackground}`);
  }
  const glassedContentBackdrop = (checks.contentBackdropFilters ?? []).find((value) => hasBackdropBlur(value));
  if (glassedContentBackdrop) {
    failures.push(`statistics content block should not use broad backdrop blur: ${glassedContentBackdrop}`);
  }
  if (checks.sceneOverflow?.overflowX !== 'hidden' || checks.sceneOverflow?.overflowY !== 'hidden') {
    failures.push(`statistics scene overflow must be hidden: ${JSON.stringify(checks.sceneOverflow)}`);
  }
  if (checks.workspaceOverflow?.overflowX !== 'hidden' || checks.workspaceOverflow?.overflowY !== 'hidden') {
    failures.push(`statistics workspace overflow must be hidden: ${JSON.stringify(checks.workspaceOverflow)}`);
  }
  if (checks.stageOverflow?.overflowY !== 'hidden') {
    failures.push(`statistics horizontal stage must hide vertical overflow: ${checks.stageOverflow?.overflowY}`);
  }
  if (checks.topbarOverflows) failures.push('statistics topbar overflows workspace width');
  if (
    checks.exportButtonText !== '导出统计图'
    || checks.exportButtonImageCount !== 1
    || checks.exportButtonAssetName !== 'mq4ojjmp-h3u2yq2.svg'
  ) {
    failures.push(
      `statistics export button contract changed: text=${checks.exportButtonText}, imageCount=${checks.exportButtonImageCount}, asset=${checks.exportButtonAssetName}`,
    );
  }
  if (!checks.categoryNavParentIsTopbar) {
    failures.push('statistics category nav must live in the same top control band');
  }
  if (!checks.rangeThumbExists || !String(checks.rangeThumbTransition ?? '').includes('transform')) {
    failures.push(`statistics range thumb is missing or not animated: exists=${checks.rangeThumbExists}, transition=${checks.rangeThumbTransition}`);
  }
  if (checks.rangeCountVar !== '4') {
    failures.push(`statistics range count CSS var changed: ${checks.rangeCountVar}`);
  }
  const rangePickerWidths = (checks.rangeWidthSamples ?? [])
    .map((sample) => sample.pickerWidth)
    .filter((width) => Number.isFinite(width));
  if (rangePickerWidths.length < 4) {
    failures.push(`statistics range picker width samples incomplete: ${JSON.stringify(checks.rangeWidthSamples)}`);
  }
  const rangeWidthByText = Object.fromEntries(
    (checks.rangeWidthSamples ?? []).map((sample) => [sample.text, sample.pickerWidth]),
  );
  const todayWidth = rangeWidthByText['今日'];
  const weekWidth = rangeWidthByText['本周'];
  const monthWidth = rangeWidthByText['本月'];
  const customWidth = rangeWidthByText['自定义'];
  if (![todayWidth, weekWidth, monthWidth, customWidth].every((width) => Number.isFinite(width))) {
    failures.push(`statistics range picker typed widths missing: ${JSON.stringify(rangeWidthByText)}`);
  } else {
    if (todayWidth > weekWidth || weekWidth !== monthWidth || customWidth < monthWidth) {
      failures.push(`statistics range picker typed widths are out of order: ${JSON.stringify(rangeWidthByText)}`);
    }
    if (customWidth > 300 || todayWidth < 120 || weekWidth < 160) {
      failures.push(`statistics range picker typed widths are outside compact topbar bounds: ${JSON.stringify(rangeWidthByText)}`);
    }
  }
  const weekRangeSample = (checks.rangeWidthSamples ?? []).find((sample) => sample.text === '本周');
  if (!weekRangeSample) {
    failures.push('statistics week range sample missing');
  } else {
    const weekDisplay = `${weekRangeSample.rangePickerDisplayText ?? ''} ${weekRangeSample.rangePickerInputValue ?? ''}`;
    if (/(?:\d)(?:st|nd|rd|th)\b/i.test(weekDisplay)) {
      failures.push(`statistics week range uses English ordinal text: ${weekDisplay}`);
    }
    if (!/第\s*\d+\s*周/.test(weekDisplay)) {
      failures.push(`statistics week range does not expose a readable Chinese week label: ${weekDisplay}`);
    }
    if ((weekRangeSample.rangePickerLabelCount ?? 0) > 0) {
      failures.push(`statistics week range renders an extra label node: ${JSON.stringify(weekRangeSample)}`);
    }
    if (weekRangeSample.rangePickerTextClipped) {
      failures.push(`statistics week range text is clipped: ${JSON.stringify(weekRangeSample)}`);
    }
  }
  const monthRangeSample = (checks.rangeWidthSamples ?? []).find((sample) => sample.text === '本月');
  if (monthRangeSample && (monthRangeSample.rangePickerLabelCount ?? 0) > 0) {
    failures.push(`statistics month range renders an extra label node: ${JSON.stringify(monthRangeSample)}`);
  }
  if (monthRangeSample?.rangePickerTextClipped) {
    failures.push(`statistics month range text is clipped: ${JSON.stringify(monthRangeSample)}`);
  }
  const todayRangeSample = (checks.rangeWidthSamples ?? []).find((sample) => sample.text === '今日');
  if (todayRangeSample && todayRangeSample.rangePickerLabelCount !== 1) {
    failures.push(`statistics today range must render exactly one readable label: ${JSON.stringify(todayRangeSample)}`);
  }
  const customRangeSample = (checks.rangeWidthSamples ?? []).find((sample) => sample.text === '自定义');
  if (customRangeSample && (customRangeSample.rangePickerLabelCount ?? 0) > 0) {
    failures.push(`statistics custom range renders an extra label node: ${JSON.stringify(customRangeSample)}`);
  }
  const topbarOverflowSample = (checks.rangeWidthSamples ?? [])
    .find((sample) => Number.isFinite(sample.topbarScrollDelta) && sample.topbarScrollDelta > 1);
  if ((checks.topbarScrollDelta ?? 0) > 1 || topbarOverflowSample) {
    failures.push(`statistics topbar scrolls after range changes: initial=${checks.topbarScrollDelta}, sample=${JSON.stringify(topbarOverflowSample)}`);
  }
  if (
    checks.topbarOverflowY !== 'visible'
    || checks.topbarRangeOverflowY !== 'visible'
    || checks.topbarOverflowX !== 'visible'
    || checks.topbarRangeOverflowX !== 'visible'
  ) {
    failures.push(
      `statistics topbar capsule shadows may be clipped: topbar=${checks.topbarOverflowX}/${checks.topbarOverflowY}, range=${checks.topbarRangeOverflowX}/${checks.topbarRangeOverflowY}`,
    );
  }
  if (!checks.categoryThumbExists || !String(checks.categoryThumbTransition ?? '').includes('transform')) {
    failures.push(`statistics category thumb is missing or not animated: exists=${checks.categoryThumbExists}, transition=${checks.categoryThumbTransition}`);
  }
  if (checks.categoryCountVar !== '5') {
    failures.push(`statistics category count CSS var changed: ${checks.categoryCountVar}`);
  }
  const expectedButtons = [
    ['全部', '全部总览', 'mq4ojjmp-yivdz8r.svg'],
    ['专注', '专注与习惯', 'mq4ojjmp-1njztdi.svg'],
    ['项目', '进度追踪', 'mq4ojjmp-88h1hkm.svg'],
    ['睡眠', '睡眠分析', 'mq4ojjmp-79zr3a9.svg'],
    ['饮食', '饮食健康', 'mq4ojjmp-c2lsbt5.svg'],
  ];
  expectedButtons.forEach(([text, label, assetName]) => {
    const button = checks.categoryButtons.find((item) => item.text === text && item.label === label);
    if (!button || button.imageCount !== 1 || button.assetName !== assetName) {
      failures.push(`statistics category button missing or uses wrong Figma icon: text=${text}, label=${label}, asset=${button?.assetName}`);
    }
  });
  const forbiddenCategoryAssets = new Set([
    'mq4ojjmp-ag57488.svg',
    'mq4ojjmp-n4u9gnk.svg',
    'mq4ojjmp-7sv4t6e.svg',
    'mq4ojjmp-qyt73g0.svg',
    'mq4ojjmp-gg3afbx.svg',
    'mq4ojjmp-h3u2yq2.svg',
  ]);
  const forbiddenCategoryButton = checks.categoryButtons.find((button) => forbiddenCategoryAssets.has(button.assetName));
  if (forbiddenCategoryButton) {
    failures.push(
      `statistics category button uses forbidden download/export-like icon: ${forbiddenCategoryButton.text}=${forbiddenCategoryButton.assetName}`,
    );
  }
  const activeButton = checks.categoryButtons.find((item) => item.isActive);
  if (activeButton && !String(activeButton.activeIconFilter ?? '').includes('invert')) {
    failures.push(`statistics active category icon is not made visible on the green thumb: filter=${activeButton.activeIconFilter}`);
  }
  if (checks.firstMetricCardOverflow !== 'visible' || checks.firstMetricInnerOverflow !== 'hidden') {
    failures.push(
      `statistics metric card overflow layering changed: outer=${checks.firstMetricCardOverflow}, inner=${checks.firstMetricInnerOverflow}`,
    );
  }
  if (
    checks.metricTitleFontSize === null
    || checks.metricTitleFontSize > 16
    || checks.metricIconWidth === null
    || checks.metricIconWidth > 28
    || checks.metricValueFontSize === null
    || checks.metricValueFontSize > 30
    || (checks.metricUnitFontSize !== null && checks.metricUnitFontSize > 18)
  ) {
    failures.push(
      `statistics metric card scale is too large: title=${checks.metricTitleFontSize}, icon=${checks.metricIconWidth}, value=${checks.metricValueFontSize}, unit=${checks.metricUnitFontSize}`,
    );
  }
  if (
    checks.firstChartCardOverflow !== 'visible'
    || checks.firstChartInnerOverflow !== 'hidden'
    || checks.firstChartDecorZIndex === null
    || checks.firstChartDecorZIndex < 3
    || !checks.firstChartDecorExtendsOutsideInner
  ) {
    failures.push(
      `statistics chart decor layering changed: outer=${checks.firstChartCardOverflow}, inner=${checks.firstChartInnerOverflow}, z=${checks.firstChartDecorZIndex}, extends=${checks.firstChartDecorExtendsOutsideInner}`,
    );
  }
  if (!checks.summaryPlantAboveBand || !checks.summaryPlantAboveWorkspace) {
    failures.push(
      `statistics summary top decor is clipped or lacks safe top space: aboveBand=${checks.summaryPlantAboveBand}, aboveWorkspace=${checks.summaryPlantAboveWorkspace}`,
    );
  }
  if (checks.summaryBandHeight === null || checks.summaryBandHeight > 180) {
    failures.push(`statistics summary band is too tall after compression: ${checks.summaryBandHeight}`);
  }
  if (checks.summaryFloorObjectFit !== 'contain') {
    failures.push(`statistics summary floor must preserve bitmap aspect ratio with contain, got ${checks.summaryFloorObjectFit}`);
  }
  if (!String(checks.arrowTransition ?? '').includes('box-shadow') || checks.arrowBoxShadow === 'none') {
    failures.push(`statistics page arrows lack visible interaction styling: transition=${checks.arrowTransition}, shadow=${checks.arrowBoxShadow}`);
  }
  if (checks.activeCategory !== 'progress') {
    failures.push(`statistics project category did not activate during QA: ${checks.activeCategory}`);
  }
  if (checks.categoryIndexVar !== '2') {
    failures.push(`statistics category thumb index did not follow the clicked project category: ${checks.categoryIndexVar}`);
  }
  if (!checks.pagerText.includes('进度追踪') || checks.pagerDotCount !== 3) {
    failures.push(`statistics project pager is invalid: text=${checks.pagerText}, dots=${checks.pagerDotCount}`);
  }
  if (!checks.projectListHasTransient || !checks.progressRecordsHasTransient) {
    failures.push('statistics whitelisted card scroll containers do not use transient scrollbars');
  }
  if (checks.documentScrollHeight > checks.documentClientHeight + 1) {
    failures.push(`statistics document has vertical overflow: ${checks.documentScrollHeight}/${checks.documentClientHeight}`);
  }
  if (checks.documentScrollWidth > checks.documentClientWidth + 1) {
    failures.push(`statistics document has horizontal overflow: ${checks.documentScrollWidth}/${checks.documentClientWidth}`);
  }
  if (!checks.workspaceRect || checks.workspaceRect.height < 620) {
    failures.push(`statistics workspace height is too small: ${checks.workspaceRect?.height ?? 'missing'}`);
  }
  if (checks.topbarRect && checks.workspaceRect && checks.topbarRect.top < checks.workspaceRect.top - 1) {
    failures.push('statistics topbar escapes workspace bounds');
  }

  if (failures.length > 0) {
    throw new Error(`Statistics visual QA failed at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const collectHealthChecks = async (page, expectedSection) => page.evaluate(async (section) => {
  const rectFor = (node) => {
    const rect = node?.getBoundingClientRect();
    return rect
      ? {
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      : null;
  };
  const maxTransitionDurationMs = (value) => Math.max(
    0,
    ...String(value ?? '')
      .split(',')
      .map((token) => token.trim())
      .map((token) => {
        const parsed = Number.parseFloat(token);
        if (!Number.isFinite(parsed)) return 0;
        return token.endsWith('ms') ? parsed : parsed * 1000;
      }),
  );
  const overflowFor = (node) => {
    if (!node) return null;
    const style = window.getComputedStyle(node);
    return {
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    };
  };
  const scrollNodeFor = (id) => {
    const node = document.querySelector(`[data-testid="${id}"]`);
    if (!node) return null;
    const style = window.getComputedStyle(node);
    return {
      id,
      className: node.className,
      hasTransientClass: node.classList.contains('transient-scrollbars'),
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      reservedWidth: Math.max(0, Math.round(node.offsetWidth - node.clientWidth)),
      reservedHeight: Math.max(0, Math.round(node.offsetHeight - node.clientHeight)),
      webkitTrackBackground: window.getComputedStyle(node, '::-webkit-scrollbar-track').backgroundColor,
      webkitCornerBackground: window.getComputedStyle(node, '::-webkit-scrollbar-corner').backgroundColor,
    };
  };

  await new Promise((resolve) => window.setTimeout(resolve, 560));

  const scene = document.querySelector('[data-testid="health-record-figma-scene"]');
  const workspace = document.querySelector('.health-record-figma-scene__workspace');
  const hero = document.querySelector('[data-testid="health-record-hero"]');
  const heroPlant = document.querySelector('[data-testid="health-record-hero-plant"]');
  const stage = document.querySelector('[data-testid="health-record-stage"]');
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  const sharedGreenhouseBackground = document.querySelector('[data-testid="lm-shared-greenhouse-background"]');
  const sceneStyle = scene ? window.getComputedStyle(scene) : null;
  const workspaceStyle = workspace ? window.getComputedStyle(workspace) : null;
  const workspaceBeforeStyle = workspace ? window.getComputedStyle(workspace, '::before') : null;
  const workspaceAfterStyle = workspace ? window.getComputedStyle(workspace, '::after') : null;
  const stageStyle = stage ? window.getComputedStyle(stage) : null;
  const expected = section === 'sleep'
    ? {
      activeClass: 'health-record-figma-scene--sleep',
      background: 'ms1yl0nr-ptpmzuj.png',
      hero: 'ms1yl0o3-tywttd3.png',
      layoutId: 'health-sleep-layout',
      requiredPanels: [
        'health-sleep-history-panel',
        'health-sleep-main-panel',
        'health-sleep-trend-panel',
        'health-sleep-import-panel',
      ],
      requiredColumns: [
        'health-sleep-history-panel',
        'health-sleep-main-panel',
        'health-sleep-trend-panel',
      ],
      allowedScrollIds: [
        'health-sleep-history-scroll',
        'health-sleep-import-preview-scroll',
      ],
      requiredAssets: [
        'ms1yl0nr-ptpmzuj.png',
        'ms1yl0o3-tywttd3.png',
        'ms1yl0ns-u53ig06.png',
        'ms1yl0o3-t5d5tcq.png',
      ],
    }
    : {
      activeClass: 'health-record-figma-scene--diet',
      background: 'ms1ylwks-ra8lxwo.png',
      hero: 'ms1ylwl2-f3o1s2c.png',
      layoutId: 'health-diet-layout',
      requiredPanels: [
        'health-diet-timeline-column',
        'health-diet-entry-column',
        'health-diet-side-column',
      ],
      requiredColumns: [
        'health-diet-timeline-column',
        'health-diet-entry-column',
        'health-diet-side-column',
      ],
      allowedScrollIds: [
        'health-diet-timeline-scroll',
        'health-diet-entry-scroll',
        'health-diet-side-column',
        'water-intake-scroll',
        'diet-favorites-scroll',
        'diet-icon-picker-scroll-container',
      ],
      requiredAssets: [
        'ms1ylwks-ra8lxwo.png',
        'ms1ylwl2-f3o1s2c.png',
        'ms1ylwl2-l6lb7of.png',
        'ms1ylwks-o62sjcx.svg',
        'ms1ylwks-zh9kqe7.svg',
      ],
    };
  const layout = document.querySelector(`[data-testid="${expected.layoutId}"]`);
  const outerNodes = [
    ['scene', scene],
    ['workspace', workspace],
    ['stage', stage],
    [expected.layoutId, layout],
  ];
  const scrollNodes = expected.allowedScrollIds
    .map(scrollNodeFor)
    .filter(Boolean);
  const panelBoxes = Object.fromEntries(
    expected.requiredPanels.map((id) => [id, rectFor(document.querySelector(`[data-testid="${id}"]`))]),
  );
  const columnBoxes = Object.fromEntries(
    expected.requiredColumns.map((id) => [id, rectFor(document.querySelector(`[data-testid="${id}"]`))]),
  );
  const renderedAssetSources = [...document.querySelectorAll('img')]
    .map((node) => ({
      src: node.getAttribute('src') ?? '',
      assetName: node.getAttribute('data-asset-name') ?? '',
    }));
  const sectionSwitch = document.querySelector('.health-record-section-switch');
  const sectionSwitchThumb = document.querySelector('[data-testid="health-record-section-switch-thumb"]');
  const sectionSwitchStyle = sectionSwitch ? window.getComputedStyle(sectionSwitch) : null;
  const sectionSwitchThumbStyle = sectionSwitchThumb ? window.getComputedStyle(sectionSwitchThumb) : null;
  const sleepMainCard = document.querySelector('.health-sleep-main-card');
  const sleepEditButton = document.querySelector('.health-sleep-main-card__edit-button');
  const sleepContent = document.querySelector('.health-sleep-main-card__content');
  const sleepBedFade = document.querySelector('[data-testid="health-sleep-main-card-bed-fade"]');
  const sleepTipPanel = document.querySelector('[data-testid="health-sleep-tip-panel"]');
  const sleepTrendPanel = document.querySelector('[data-testid="health-sleep-trend-panel"]');
  const sleepImportPanel = document.querySelector('[data-testid="health-sleep-import-panel"]');
  const sleepImportConfirmRow = document.querySelector('.health-sleep-import-panel__confirm-row');
  const sleepImportConfirmButton = document.querySelector('.health-sleep-import-confirm');
  const sleepImportGardenDecor = document.querySelector('.health-sleep-import-panel__garden-decor');
  const sleepImportLowerDecor = document.querySelector('.health-sleep-import-panel__lower-decor');
  const sleepImportContent = document.querySelector('.health-sleep-import-panel__content');
  const sleepImportGardenDecorStyle = sleepImportGardenDecor
    ? window.getComputedStyle(sleepImportGardenDecor)
    : null;
  const sleepImportLowerDecorStyle = sleepImportLowerDecor
    ? window.getComputedStyle(sleepImportLowerDecor)
    : null;
  const sleepImportContentStyle = sleepImportContent ? window.getComputedStyle(sleepImportContent) : null;
  const sleepHistoryRangeSwitch = document.querySelector('.health-sleep-history-range');
  const dietTimelineRangeSwitch = document.querySelector('.health-diet-timeline-range');
  const sleepHistoryRangeSwitchThumb = sleepHistoryRangeSwitch?.querySelector('.health-record-range-switch__thumb');
  const dietTimelineRangeSwitchThumb = dietTimelineRangeSwitch?.querySelector('.health-record-range-switch__thumb');
  const oldSleepHistoryRangeButton = document.querySelector('.health-sleep-history-all');
  const oldDietTimelineRangeButton = document.querySelector('.health-diet-timeline-all');
  const waterTrackerCard = document.querySelector('.water-tracker-card');
  const healthGlassPanel = document.querySelector('.health-record-glass-panel');
  const healthGlassPanelBeforeStyle = healthGlassPanel
    ? window.getComputedStyle(healthGlassPanel, '::before')
    : null;
  const waterIntakeScroll = document.querySelector('[data-testid="water-intake-scroll"]');
  const waterIntakeScrollStyle = waterIntakeScroll ? window.getComputedStyle(waterIntakeScroll) : null;
  const healthGlassPanelStyle = healthGlassPanel ? window.getComputedStyle(healthGlassPanel) : null;
  const waterTrackerCardStyle = waterTrackerCard ? window.getComputedStyle(waterTrackerCard) : null;
  const waterTrackerCardBeforeStyle = waterTrackerCard
    ? window.getComputedStyle(waterTrackerCard, '::before')
    : null;
  const waterProgressBackdrop = document.querySelector(
    '.water-tracker-card__progress-backdrop, [data-asset-name="ms1ylwks-mjh0q0p.png"]',
  );
  const dietEntryScroll = document.querySelector('[data-testid="health-diet-entry-scroll"]');
  const dietEntryActions = document.querySelector('[data-testid="diet-quick-entry-actions"]');
  const dietQuickEntryNameInput = document.querySelector('.diet-quick-entry-name-input');
  const dietQuickEntryNameInnerInput = dietQuickEntryNameInput?.querySelector('input')
    ?? document.querySelector('.ant-input-affix-wrapper.diet-quick-entry-name-input .ant-input');
  const dietFavoritesCard = document.querySelector('.diet-favorites-panel-card');
  const dietFavoritesHead = dietFavoritesCard?.querySelector('.ant-card-head');
  const dietFavoritesTitle = document.querySelector('[data-testid="diet-favorites-panel-title"]');
  const dietFavoritesList = document.querySelector('.diet-favorites-panel-list');
  const rangeSwitches = [...document.querySelectorAll('.health-record-range-switch')];
  const rangeSwitchThumbs = [...document.querySelectorAll('.health-record-range-switch__thumb')];
  const bottomAlignedPanelIds = section === 'sleep'
    ? ['health-sleep-history-panel', 'health-sleep-trend-panel', 'health-sleep-import-panel']
    : ['health-diet-timeline-column', 'health-diet-entry-column', 'health-diet-side-column'];
  const bottomAlignedPanels = Object.fromEntries(
    bottomAlignedPanelIds.map((id) => [id, rectFor(document.querySelector(`[data-testid="${id}"]`))]),
  );
  const workspaceBottom = workspace ? Math.round(workspace.getBoundingClientRect().bottom) : null;
  const html = document.documentElement.innerHTML;

  return {
    expectedSection: section,
    hasScene: Boolean(scene),
    sceneClassName: scene?.className ?? '',
    activeSection: scene?.getAttribute('data-active-section') ?? null,
    sceneBackgroundSource: scene?.getAttribute('data-background-source') ?? null,
    sceneBackgroundAsset: scene?.getAttribute('data-background-asset') ?? null,
    healthSurfaceAsset: scene?.getAttribute('data-health-surface-asset') ?? null,
    generatedUiAssets: scene?.getAttribute('data-generated-ui-assets') ?? null,
    glassTextureOpacity: sceneStyle?.getPropertyValue('--health-record-glass-texture-opacity').trim() ?? '',
    paperTextureOpacity: sceneStyle?.getPropertyValue('--health-record-paper-texture-opacity').trim() ?? '',
    mistTextureOpacity: sceneStyle?.getPropertyValue('--health-record-mist-texture-opacity').trim() ?? '',
    sceneBackgroundImage: sceneStyle?.backgroundImage ?? '',
    hasWorkspace: Boolean(workspace),
    workspaceSurface: workspace?.getAttribute('data-workspace-surface') ?? null,
    workspaceBackground: workspaceStyle?.backgroundImage || workspaceStyle?.backgroundColor || null,
    workspaceBoxShadow: workspaceStyle?.boxShadow ?? null,
    workspaceBorderTopWidth: workspaceStyle?.borderTopWidth ?? null,
    workspaceBackdropFilter: workspaceStyle?.backdropFilter || workspaceStyle?.webkitBackdropFilter || null,
    workspaceBeforeDisplay: workspaceBeforeStyle?.display ?? null,
    workspaceAfterDisplay: workspaceAfterStyle?.display ?? null,
    workspaceBottom,
    hasHero: Boolean(hero),
    hasStage: Boolean(stage),
    hasLayout: Boolean(layout),
    heroAssetName: heroPlant?.getAttribute('data-asset-name') ?? null,
    hasSharedGreenhouseBackground: Boolean(sharedGreenhouseBackground),
    viewportHasSharedClass: viewport?.classList.contains('lm-page-viewport--shared-greenhouse') ?? false,
    sceneBox: rectFor(scene),
    workspaceBox: rectFor(workspace),
    heroBox: rectFor(hero),
    stageBox: rectFor(stage),
    layoutBox: rectFor(layout),
    panelBoxes,
    columnBoxes,
    bottomAlignedPanels,
    outerOverflows: outerNodes.map(([id, node]) => ({
      id,
      overflow: overflowFor(node),
    })),
    scrollNodes,
    renderedAssetSources,
    requiredAssets: expected.requiredAssets,
    expectedBackgroundAsset: expected.background,
    expectedHeroAsset: expected.hero,
    expectedActiveClass: expected.activeClass,
    hasTopAIEntry: Boolean(document.querySelector('[data-testid="health-record-ai-chat-entry"]')),
    sectionSwitchActive: sectionSwitch?.getAttribute('data-active-section') ?? null,
    sectionSwitchVisualStyle: sectionSwitch?.getAttribute('data-visual-style') ?? null,
    sectionSwitchBackgroundImage: sectionSwitchStyle?.backgroundImage ?? '',
    hasSectionSwitchThumb: Boolean(sectionSwitchThumb),
    sectionSwitchThumbTransitionProperty: sectionSwitchThumbStyle?.transitionProperty ?? '',
    sectionSwitchThumbTransitionDuration: sectionSwitchThumbStyle?.transitionDuration ?? '',
    sectionSwitchThumbTransitionDurationMs: maxTransitionDurationMs(
      sectionSwitchThumbStyle?.transitionDuration,
    ),
    stageAnimationDuration: stageStyle?.animationDuration ?? '',
    stageAnimationDurationMs: maxTransitionDurationMs(stageStyle?.animationDuration),
    sleepMainCardBox: rectFor(sleepMainCard),
    sleepMainCardClassName: sleepMainCard?.className ?? '',
    sleepMainCardHasRecord: sleepMainCard?.getAttribute('data-has-record') ?? null,
    hasSleepBedFade: Boolean(sleepBedFade),
    sleepBedFadeClassName: sleepBedFade?.className ?? '',
    hasSleepTipPanel: Boolean(sleepTipPanel),
    sleepTrendParentClassName: sleepTrendPanel?.parentElement?.className ?? '',
    sleepImportParentClassName: sleepImportPanel?.parentElement?.className ?? '',
    sleepImportConfirmRowBox: rectFor(sleepImportConfirmRow),
    sleepImportConfirmButtonBox: rectFor(sleepImportConfirmButton),
    sleepImportPanelBox: rectFor(sleepImportPanel),
    sleepImportGardenDecorBox: rectFor(sleepImportGardenDecor),
    sleepImportLowerDecorBox: rectFor(sleepImportLowerDecor),
    sleepImportGardenDecorParentIsPanel: sleepImportGardenDecor?.parentElement === sleepImportPanel,
    sleepImportLowerDecorParentIsPanel: sleepImportLowerDecor?.parentElement === sleepImportPanel,
    sleepImportGardenDecorZIndex: sleepImportGardenDecorStyle?.zIndex ?? '',
    sleepImportLowerDecorZIndex: sleepImportLowerDecorStyle?.zIndex ?? '',
    sleepImportContentZIndex: sleepImportContentStyle?.zIndex ?? '',
    sleepImportGardenDecorPointerEvents: sleepImportGardenDecorStyle?.pointerEvents ?? '',
    sleepImportLowerDecorPointerEvents: sleepImportLowerDecorStyle?.pointerEvents ?? '',
    hasSleepHistoryRangeSwitch: Boolean(sleepHistoryRangeSwitch),
    sleepHistoryRangeVisualStyle: sleepHistoryRangeSwitch?.getAttribute('data-visual-style') ?? null,
    sleepHistoryRangeActiveOption: sleepHistoryRangeSwitch?.getAttribute('data-active-option') ?? null,
    sleepHistoryRangeThumbTransitionProperty: sleepHistoryRangeSwitchThumb
      ? window.getComputedStyle(sleepHistoryRangeSwitchThumb).transitionProperty
      : '',
    hasDietTimelineRangeSwitch: Boolean(dietTimelineRangeSwitch),
    dietTimelineRangeVisualStyle: dietTimelineRangeSwitch?.getAttribute('data-visual-style') ?? null,
    dietTimelineRangeActiveOption: dietTimelineRangeSwitch?.getAttribute('data-active-option') ?? null,
    dietTimelineRangeThumbTransitionProperty: dietTimelineRangeSwitchThumb
      ? window.getComputedStyle(dietTimelineRangeSwitchThumb).transitionProperty
      : '',
    rangeSwitchVisualStyles: rangeSwitches.map((node) => node.getAttribute('data-visual-style') ?? null),
    rangeSwitchThumbTransitionProperties: rangeSwitchThumbs.map((node) => window.getComputedStyle(node).transitionProperty),
    hasOldSleepHistoryRangeButton: Boolean(oldSleepHistoryRangeButton),
    hasOldDietTimelineRangeButton: Boolean(oldDietTimelineRangeButton),
    sleepMainCardDensity: sleepMainCard?.getAttribute('data-density') ?? null,
    sleepEditButtonBox: rectFor(sleepEditButton),
    sleepEditButtonClassName: sleepEditButton?.className ?? '',
    sleepContentBox: rectFor(sleepContent),
    sleepContentText: sleepContent?.textContent ?? '',
    healthGlassTextureBackground: healthGlassPanelStyle?.backgroundImage ?? '',
    healthGlassTextureSize: healthGlassPanelStyle?.backgroundSize ?? '',
    healthGlassTextureLayerBackground: healthGlassPanelBeforeStyle?.backgroundImage ?? '',
    healthGlassTextureLayerOpacity: healthGlassPanelBeforeStyle?.opacity ?? '',
    waterHydrated: waterTrackerCard?.getAttribute('data-water-hydrated') ?? null,
    waterPaperTextureBackground: waterTrackerCardStyle?.backgroundImage ?? '',
    waterPaperTextureSize: waterTrackerCardStyle?.backgroundSize ?? '',
    waterTextureLayerBackground: waterTrackerCardBeforeStyle?.backgroundImage ?? '',
    waterTextureLayerOpacity: waterTrackerCardBeforeStyle?.opacity ?? '',
    waterRawPercent: waterTrackerCard?.getAttribute('data-water-percent-raw') ?? null,
    hasWaterIntakeScroll: Boolean(waterIntakeScroll),
    waterIntakeScrollClassName: waterIntakeScroll?.className ?? '',
    waterIntakeScrollOverflowY: waterIntakeScrollStyle?.overflowY ?? null,
    waterIntakeScrollMaxHeight: waterIntakeScrollStyle?.maxHeight ?? null,
    waterIntakeScrollInsideCard: Boolean(waterTrackerCard && waterIntakeScroll && waterTrackerCard.contains(waterIntakeScroll)),
    hasWaterProgressBackdrop: Boolean(waterProgressBackdrop),
    hasDietFavoritesCard: Boolean(dietFavoritesCard),
    dietFavoritesHasReuseLabel: (dietFavoritesCard?.textContent ?? '').includes('长期复用'),
    hasDietEntryActions: Boolean(dietEntryActions),
    dietQuickEntryNameInputClassName: dietQuickEntryNameInput?.className ?? '',
    dietQuickEntryNameInputBackground: dietQuickEntryNameInput
      ? (window.getComputedStyle(dietQuickEntryNameInput).backgroundImage || window.getComputedStyle(dietQuickEntryNameInput).backgroundColor)
      : null,
    dietQuickEntryNameInnerInputBackground: dietQuickEntryNameInnerInput
      ? (window.getComputedStyle(dietQuickEntryNameInnerInput).backgroundImage || window.getComputedStyle(dietQuickEntryNameInnerInput).backgroundColor)
      : null,
    dietEntryActionsText: dietEntryActions?.textContent ?? '',
    dietEntryActionsInsideFieldScroll: Boolean(
      dietEntryScroll && dietEntryActions && dietEntryScroll.contains(dietEntryActions),
    ),
    dietFavoritesHeadHeight: dietFavoritesHead ? Math.round(dietFavoritesHead.getBoundingClientRect().height) : null,
    dietFavoritesHeadFlexShrink: dietFavoritesHead ? window.getComputedStyle(dietFavoritesHead).flexShrink : null,
    dietFavoritesTitleClassName: dietFavoritesTitle?.className ?? '',
    dietFavoritesTitleWhiteSpace: dietFavoritesTitle ? window.getComputedStyle(dietFavoritesTitle).whiteSpace : null,
    dietFavoritesListOverflowY: dietFavoritesList ? window.getComputedStyle(dietFavoritesList).overflowY : null,
    containsDirectFigmaReference: html.includes('.figma'),
    documentScrollHeight: document.documentElement.scrollHeight,
    documentClientHeight: document.documentElement.clientHeight,
    documentScrollWidth: document.documentElement.scrollWidth,
    documentClientWidth: document.documentElement.clientWidth,
  };
}, expectedSection);

const assertHealthChecks = (checks, viewport) => {
  const failures = [];
  const boxesOverlap = (left, right) => Boolean(left && right
    && left.left < right.right
    && left.right > right.left
    && left.top < right.bottom
    && left.bottom > right.top);

  if (!checks.hasScene) failures.push('missing health record scene');
  if (!checks.hasWorkspace) failures.push('missing health record workspace');
  if (!checks.hasHero) failures.push('missing health record hero');
  if (!checks.hasStage) failures.push('missing health record stage');
  if (!checks.hasLayout) failures.push(`missing ${checks.expectedSection} layout`);
  if (checks.workspaceSurface !== 'transparent-layout') {
    failures.push(`health workspace must be a transparent layout container: ${checks.workspaceSurface}`);
  }
  if (!['none', 'rgba(0, 0, 0, 0)', 'transparent'].includes(String(checks.workspaceBackground ?? ''))) {
    failures.push(`health workspace still paints a large card background: ${checks.workspaceBackground}`);
  }
  if (!['none', ''].includes(String(checks.workspaceBoxShadow ?? ''))) {
    failures.push(`health workspace still has a large card shadow: ${checks.workspaceBoxShadow}`);
  }
  if (checks.workspaceBorderTopWidth !== '0px') {
    failures.push(`health workspace still has a visible large-card border: ${checks.workspaceBorderTopWidth}`);
  }
  if (!['none', ''].includes(String(checks.workspaceBackdropFilter ?? ''))) {
    failures.push(`health workspace still applies large-card backdrop blur: ${checks.workspaceBackdropFilter}`);
  }
  if (checks.workspaceBeforeDisplay !== 'none' || checks.workspaceAfterDisplay !== 'none') {
    failures.push(`health workspace pseudo large-card layers are still visible: before=${checks.workspaceBeforeDisplay}, after=${checks.workspaceAfterDisplay}`);
  }
  if (!String(checks.sceneClassName ?? '').includes(checks.expectedActiveClass)) {
    failures.push(`health scene active class changed: ${checks.sceneClassName}`);
  }
  if (checks.activeSection !== checks.expectedSection) {
    failures.push(`health active section is ${checks.activeSection}, expected ${checks.expectedSection}`);
  }
  if (checks.sceneBackgroundSource !== 'app-shared-greenhouse') {
    failures.push(`health scene background source is ${checks.sceneBackgroundSource}`);
  }
  if (checks.sceneBackgroundAsset !== 'daily-summary-garden/garden-ground.png') {
    failures.push(`health scene background asset is ${checks.sceneBackgroundAsset}, expected daily-summary-garden/garden-ground.png`);
  }
  if (String(checks.sceneBackgroundImage ?? '').includes(checks.expectedBackgroundAsset)) {
    failures.push(`health scene still paints the old full-page health background: ${checks.sceneBackgroundImage}`);
  }
  if (checks.healthSurfaceAsset !== checks.expectedBackgroundAsset) {
    failures.push(`health local surface asset is ${checks.healthSurfaceAsset}, expected ${checks.expectedBackgroundAsset}`);
  }
  if (checks.generatedUiAssets !== 'health-material-pilot') {
    failures.push(`health material pilot marker changed: ${checks.generatedUiAssets}`);
  }
  if (
    checks.glassTextureOpacity !== '0.08'
    || checks.paperTextureOpacity !== '0.06'
    || checks.mistTextureOpacity !== '0.08'
  ) {
    failures.push(
      `health texture opacity contract changed: glass=${checks.glassTextureOpacity}, paper=${checks.paperTextureOpacity}, mist=${checks.mistTextureOpacity}`,
    );
  }
  if (checks.heroAssetName !== checks.expectedHeroAsset) {
    failures.push(`health hero asset is ${checks.heroAssetName}, expected ${checks.expectedHeroAsset}`);
  }
  if (!checks.hasSharedGreenhouseBackground || !checks.viewportHasSharedClass) {
    failures.push('health scene must use the shared greenhouse viewport background');
  }
  if (checks.containsDirectFigmaReference) {
    failures.push('health scene contains direct .figma runtime references');
  }
  if (checks.hasTopAIEntry) {
    failures.push('health scene must not render the removed top AI assistant entry');
  }
  if (!checks.hasSectionSwitchThumb) {
    failures.push('health section switch is missing the animated thumb layer');
  }
  if (checks.sectionSwitchVisualStyle !== 'statistics-greenhouse') {
    failures.push(`health section switch must use statistics greenhouse style: ${checks.sectionSwitchVisualStyle}`);
  }
  if (checks.sectionSwitchActive !== checks.expectedSection) {
    failures.push(`health section switch active state is ${checks.sectionSwitchActive}, expected ${checks.expectedSection}`);
  }
  if (
    checks.hasSectionSwitchThumb
    && (
      !/(transform|width|all)/.test(String(checks.sectionSwitchThumbTransitionProperty ?? ''))
      || checks.sectionSwitchThumbTransitionDurationMs < 320
    )
  ) {
    failures.push(
      `health section switch thumb must move smoothly: property=${checks.sectionSwitchThumbTransitionProperty}, duration=${checks.sectionSwitchThumbTransitionDuration}`,
    );
  }
  if (checks.stageAnimationDurationMs < 320) {
    failures.push(
      `health section content transition is too short: duration=${checks.stageAnimationDuration}`,
    );
  }

  if (!String(checks.healthGlassTextureLayerBackground ?? '').includes('texture-health-glass-condensation-soft')) {
    failures.push(`health glass panel layer is missing the generated condensation texture: ${checks.healthGlassTextureLayerBackground}`);
  }
  if (checks.healthGlassTextureBackground.includes('texture-health-glass-condensation-soft')) {
    failures.push('health glass texture must not be painted directly in the content background stack');
  }
  if (checks.healthGlassTextureLayerOpacity !== '0.08') {
    failures.push(`health glass texture layer opacity changed: ${checks.healthGlassTextureLayerOpacity}`);
  }
  if (String(checks.healthGlassTextureSize ?? '').startsWith('520px')) {
    failures.push(`health glass panel regressed to small repeated texture tiles: ${checks.healthGlassTextureSize}`);
  }

  const assetText = `${JSON.stringify(checks.renderedAssetSources)} ${checks.sceneBackgroundImage ?? ''} ${checks.healthSurfaceAsset ?? ''}`;
  const missingAssets = checks.requiredAssets.filter((assetName) => !assetText.includes(assetName));
  if (missingAssets.length > 0) {
    failures.push(`health required runtime assets are missing: ${missingAssets.join(', ')}`);
  }

  const missingPanels = Object.entries(checks.panelBoxes ?? {})
    .filter(([, box]) => !box)
    .map(([id]) => id);
  if (missingPanels.length > 0) {
    failures.push(`health panels are missing: ${missingPanels.join(', ')}`);
  }
  const narrowColumns = Object.entries(checks.columnBoxes ?? {})
    .filter(([, box]) => !box || box.width < 230 || box.height < 260)
    .map(([id, box]) => `${id}:${box ? `${box.width}x${box.height}` : 'missing'}`);
  if (narrowColumns.length > 0) {
    failures.push(`health columns are too small or missing: ${narrowColumns.join(', ')}`);
  }
  if (!checks.stageBox || checks.stageBox.height < 520) {
    failures.push(`health stage is too short: ${checks.stageBox?.height ?? 'missing'}`);
  }
  const bottomMisalignedPanels = Object.entries(checks.bottomAlignedPanels ?? {})
    .filter(([, box]) => {
      if (!box || !Number.isFinite(checks.workspaceBottom)) return true;
      return Math.abs(box.bottom - checks.workspaceBottom) > 10;
    })
    .map(([id, box]) => `${id}:${box ? `bottom=${box.bottom}, workspace=${checks.workspaceBottom}` : 'missing'}`);
  if (bottomMisalignedPanels.length > 0) {
    failures.push(`health floating cards must align their bottom edge with the stone wall: ${bottomMisalignedPanels.join('; ')}`);
  }
  const outerScrollers = (checks.outerOverflows ?? []).filter((item) => {
    const overflow = item.overflow;
    if (!overflow) return true;
    const overflowsVertically = overflow.scrollHeight > overflow.clientHeight + 2;
    const overflowsHorizontally = overflow.scrollWidth > overflow.clientWidth + 2;
    const allowsScroll = /(auto|scroll)/.test(`${overflow.overflowX} ${overflow.overflowY}`);
    return allowsScroll && (overflowsVertically || overflowsHorizontally);
  });
  if (outerScrollers.length > 0) {
    failures.push(`health outer containers became scroll containers: ${JSON.stringify(outerScrollers)}`);
  }
  const requiredScrollIds = checks.expectedSection === 'sleep'
    ? ['health-sleep-history-scroll']
    : ['health-diet-timeline-scroll', 'health-diet-entry-scroll', 'health-diet-side-column', 'water-intake-scroll'];
  const scrollById = new Map((checks.scrollNodes ?? []).map((node) => [node.id, node]));
  const missingScrollIds = requiredScrollIds.filter((id) => !scrollById.has(id));
  if (missingScrollIds.length > 0) {
    failures.push(`health required scroll containers are missing: ${missingScrollIds.join(', ')}`);
  }
  const scrollWithoutTransient = (checks.scrollNodes ?? []).filter((node) => !node.hasTransientClass);
  if (scrollWithoutTransient.length > 0) {
    failures.push(`health scroll containers lack transient scrollbars: ${JSON.stringify(scrollWithoutTransient)}`);
  }
  const scrollbarsWithReservedSpace = (checks.scrollNodes ?? []).filter((node) => node.reservedWidth > 1 || node.reservedHeight > 1);
  if (scrollbarsWithReservedSpace.length > 0) {
    failures.push(`health scrollbars reserve layout space: ${JSON.stringify(scrollbarsWithReservedSpace)}`);
  }
  const scrollbarsWithTracks = (checks.scrollNodes ?? []).filter((node) => (
    node.webkitTrackBackground
    && node.webkitTrackBackground !== 'rgba(0, 0, 0, 0)'
    && node.webkitTrackBackground !== 'transparent'
  ) || (
    node.webkitCornerBackground
    && node.webkitCornerBackground !== 'rgba(0, 0, 0, 0)'
    && node.webkitCornerBackground !== 'transparent'
  ));
  if (scrollbarsWithTracks.length > 0) {
    failures.push(`health scrollbars expose track/corner backgrounds: ${JSON.stringify(scrollbarsWithTracks)}`);
  }
  if (checks.documentScrollHeight > checks.documentClientHeight + 2) {
    failures.push(`health document has vertical overflow: ${checks.documentScrollHeight}/${checks.documentClientHeight}`);
  }
  if (checks.documentScrollWidth > checks.documentClientWidth + 2) {
    failures.push(`health document has horizontal overflow: ${checks.documentScrollWidth}/${checks.documentClientWidth}`);
  }
  if (!checks.layoutBox || checks.layoutBox.right > viewport.width + 2 || checks.layoutBox.left < -2) {
    failures.push(`health layout escapes viewport horizontally: ${JSON.stringify(checks.layoutBox)}`);
  }
  if (checks.expectedSection === 'sleep') {
    if (checks.hasSleepTipPanel) {
      failures.push('health sleep tip panel should be removed from the refreshed layout');
    }
    if (!checks.hasSleepBedFade || !String(checks.sleepBedFadeClassName ?? '').includes('health-sleep-main-card__bed-shell')) {
      failures.push(`health sleep bed image lacks the feather shell: ${checks.sleepBedFadeClassName}`);
    }
    if (!String(checks.sleepTrendParentClassName ?? '').includes('health-sleep-side-column')) {
      failures.push(`health sleep trend panel must live in the right side column: parent=${checks.sleepTrendParentClassName}`);
    }
    if (!String(checks.sleepImportParentClassName ?? '').includes('health-sleep-main-column')) {
      failures.push(`health sleep import panel must live below the main card in the main column: parent=${checks.sleepImportParentClassName}`);
    }
    if (!checks.hasSleepHistoryRangeSwitch || checks.hasOldSleepHistoryRangeButton) {
      failures.push(
        `health sleep history range must use the two-option slider: hasSlider=${checks.hasSleepHistoryRangeSwitch}, hasOldButton=${checks.hasOldSleepHistoryRangeButton}`,
      );
    }
    if (checks.sleepHistoryRangeVisualStyle !== 'statistics-greenhouse') {
      failures.push(`health sleep history range must copy statistics slider styling: ${checks.sleepHistoryRangeVisualStyle}`);
    }
    if (!String(checks.sleepHistoryRangeThumbTransitionProperty ?? '').includes('transform')) {
      failures.push(`health sleep history range thumb is not animated by transform: ${checks.sleepHistoryRangeThumbTransitionProperty}`);
    }
    if (!['first', 'second'].includes(checks.sleepHistoryRangeActiveOption)) {
      failures.push(`health sleep history range slider has invalid active option: ${checks.sleepHistoryRangeActiveOption}`);
    }
    for (const [label, box] of [
      ['garden', checks.sleepImportGardenDecorBox],
      ['lower', checks.sleepImportLowerDecorBox],
    ]) {
      if (!box || !checks.sleepImportConfirmButtonBox || !checks.sleepImportPanelBox) {
        failures.push(`health sleep import ${label} decor, panel, or confirm button is missing`);
        continue;
      }
    }
    if (!checks.sleepImportGardenDecorParentIsPanel || !checks.sleepImportLowerDecorParentIsPanel) {
      failures.push(
        'health sleep import decor must be direct card-level decorations',
      );
    }
    const importPanel = checks.sleepImportPanelBox;
    const gardenBox = checks.sleepImportGardenDecorBox;
    const lowerBox = checks.sleepImportLowerDecorBox;
    if (
      !gardenBox
      || !importPanel
      || Math.abs(gardenBox.right - importPanel.right) > 28
      || Math.abs(gardenBox.bottom - importPanel.bottom) > 20
    ) {
      failures.push(`health sleep import right decor must anchor to the card bottom-right: ${JSON.stringify(gardenBox)}`);
    }
    if (
      !lowerBox
      || !importPanel
      || Math.abs(lowerBox.left - importPanel.left) > 28
      || Math.abs(lowerBox.bottom - importPanel.bottom) > 20
    ) {
      failures.push(`health sleep import left decor must anchor to the card bottom-left: ${JSON.stringify(lowerBox)}`);
    }
    const decorZIndex = Math.min(
      Number.parseInt(checks.sleepImportGardenDecorZIndex, 10) || 0,
      Number.parseInt(checks.sleepImportLowerDecorZIndex, 10) || 0,
    );
    const contentZIndex = Number.parseInt(checks.sleepImportContentZIndex, 10) || 0;
    if (
      decorZIndex <= contentZIndex
      || checks.sleepImportGardenDecorPointerEvents !== 'none'
      || checks.sleepImportLowerDecorPointerEvents !== 'none'
    ) {
      failures.push(
        `health sleep import decor must be layered above content without intercepting clicks: decor=${decorZIndex}, content=${contentZIndex}`,
      );
    }
    if (
      checks.sleepImportConfirmButtonBox
      && importPanel
      && importPanel.bottom - checks.sleepImportConfirmButtonBox.bottom > 52
    ) {
      failures.push(
        `health sleep import confirm button leaves too much bottom blank space: ${importPanel.bottom - checks.sleepImportConfirmButtonBox.bottom}`,
      );
    }
    if (checks.sleepMainCardHasRecord !== 'true') {
      failures.push(`health sleep visual QA must cover the record state, got data-has-record=${checks.sleepMainCardHasRecord}`);
    }
    if (!String(checks.sleepMainCardClassName ?? '').includes('health-sleep-main-card--has-record')) {
      failures.push(`health sleep main card lacks has-record modifier: ${checks.sleepMainCardClassName}`);
    }
    if (checks.sleepMainCardDensity !== 'compact-record') {
      failures.push(`health sleep main card must keep the compact record density contract: ${checks.sleepMainCardDensity}`);
    }
    if (!String(checks.sleepEditButtonClassName ?? '').includes('health-sleep-main-card__edit-button--record')) {
      failures.push(`health sleep edit button lacks record modifier: ${checks.sleepEditButtonClassName}`);
    }
    if (checks.sleepMainCardBox && checks.sleepEditButtonBox) {
      const topGap = checks.sleepEditButtonBox.top - checks.sleepMainCardBox.top;
      const rightGap = checks.sleepMainCardBox.right - checks.sleepEditButtonBox.right;
      if (topGap < -1 || topGap > 56 || rightGap < -1 || rightGap > 56) {
        failures.push(`health sleep edit button is not pinned to the upper-right corner: topGap=${topGap}, rightGap=${rightGap}`);
      }
    } else {
      failures.push(`health sleep main card or edit button missing: card=${JSON.stringify(checks.sleepMainCardBox)}, button=${JSON.stringify(checks.sleepEditButtonBox)}`);
    }
    if (boxesOverlap(checks.sleepEditButtonBox, checks.sleepContentBox)) {
      failures.push(
        `health sleep edit button overlaps record content: button=${JSON.stringify(checks.sleepEditButtonBox)}, content=${JSON.stringify(checks.sleepContentBox)}`,
      );
    }
    if (!String(checks.sleepContentText ?? '').includes('起床精力') || !String(checks.sleepContentText ?? '').includes('入睡耗时')) {
      failures.push(`health sleep record detail text is missing: ${checks.sleepContentText}`);
    }
  }
  if (checks.expectedSection === 'diet') {
    if (!checks.hasDietTimelineRangeSwitch || checks.hasOldDietTimelineRangeButton) {
      failures.push(
        `health diet timeline range must use the two-option slider: hasSlider=${checks.hasDietTimelineRangeSwitch}, hasOldButton=${checks.hasOldDietTimelineRangeButton}`,
      );
    }
    if (checks.dietTimelineRangeVisualStyle !== 'statistics-greenhouse') {
      failures.push(`health diet timeline range must copy statistics slider styling: ${checks.dietTimelineRangeVisualStyle}`);
    }
    if (!String(checks.dietTimelineRangeThumbTransitionProperty ?? '').includes('transform')) {
      failures.push(`health diet timeline range thumb is not animated by transform: ${checks.dietTimelineRangeThumbTransitionProperty}`);
    }
    if (!['first', 'second'].includes(checks.dietTimelineRangeActiveOption)) {
      failures.push(`health diet timeline range slider has invalid active option: ${checks.dietTimelineRangeActiveOption}`);
    }
    if (checks.dietFavoritesHeadHeight === null || checks.dietFavoritesHeadHeight < 34 || checks.dietFavoritesHeadHeight > 44) {
      failures.push(`health diet favorites title bar height must stay fixed and narrow: ${checks.dietFavoritesHeadHeight}`);
    }
    if (!String(checks.dietFavoritesTitleClassName ?? '').includes('diet-favorites-panel-card__title')) {
      failures.push(`health diet favorites title lacks fixed-header class: ${checks.dietFavoritesTitleClassName}`);
    }
    if (checks.dietFavoritesTitleWhiteSpace !== 'nowrap') {
      failures.push(`health diet favorites title must not expand header height: white-space=${checks.dietFavoritesTitleWhiteSpace}`);
    }
    if (checks.dietFavoritesListOverflowY !== 'auto') {
      failures.push(`health diet favorites list must scroll inside a fixed card body: overflowY=${checks.dietFavoritesListOverflowY}`);
    }
    if (!String(checks.dietQuickEntryNameInputClassName ?? '').includes('diet-quick-entry-name-input')) {
      failures.push(`health diet quick-entry name input lacks the single-material class: ${checks.dietQuickEntryNameInputClassName}`);
    }
    if (!['none', 'rgba(0, 0, 0, 0)', 'transparent'].includes(String(checks.dietQuickEntryNameInnerInputBackground ?? ''))) {
      failures.push(`health diet quick-entry name inner input still paints a nested material: ${checks.dietQuickEntryNameInnerInputBackground}`);
    }
    if (checks.waterHydrated !== 'true') {
      failures.push(`health diet water tracker did not finish with a hydrated stable shell: ${checks.waterHydrated}`);
    }
    if (!String(checks.waterTextureLayerBackground ?? '').includes('texture-health-paper-fiber-warm')) {
      failures.push(`health diet water tracker layer is missing the generated paper texture: ${checks.waterTextureLayerBackground}`);
    }
    if (checks.waterPaperTextureBackground.includes('texture-health-paper-fiber-warm')) {
      failures.push('health diet water paper texture must not be painted directly in the content background stack');
    }
    if (checks.waterTextureLayerOpacity !== '0.06') {
      failures.push(`health diet water texture layer opacity changed: ${checks.waterTextureLayerOpacity}`);
    }
    if (String(checks.waterPaperTextureSize ?? '').startsWith('520px')) {
      failures.push(`health diet water tracker regressed to small repeated texture tiles: ${checks.waterPaperTextureSize}`);
    }
    if (!checks.hasWaterIntakeScroll || !checks.waterIntakeScrollInsideCard) {
      failures.push(
        `health diet water intake rows must scroll inside the water card: has=${checks.hasWaterIntakeScroll}, inside=${checks.waterIntakeScrollInsideCard}`,
      );
    }
    if (!String(checks.waterIntakeScrollClassName ?? '').includes('transient-scrollbars')) {
      failures.push(`health diet water intake scroll lacks transient scrollbar: ${checks.waterIntakeScrollClassName}`);
    }
    if (checks.waterIntakeScrollOverflowY !== 'auto') {
      failures.push(`health diet water intake scroll must use internal overflow: ${checks.waterIntakeScrollOverflowY}`);
    }
    if (!checks.hasDietFavoritesCard) {
      failures.push('health diet favorites card is missing below the water tracker');
    }
    if (checks.dietFavoritesHasReuseLabel) {
      failures.push('health diet favorites card must not render the removed reuse label');
    }
    if (checks.hasWaterProgressBackdrop) {
      failures.push('health diet water tracker still renders the old fixed blue progress backdrop');
    }
    if (!checks.hasDietEntryActions) {
      failures.push('health diet quick-entry actions are missing');
    }
    if (checks.dietEntryActionsInsideFieldScroll) {
      failures.push('health diet quick-entry actions must stay outside the field scroll area');
    }
    const actionText = String(checks.dietEntryActionsText ?? '').replace(/\s+/g, '');
    for (const label of ['保存到常吃', '清空', '保存记录']) {
      if (!actionText.includes(label)) {
        failures.push(`health diet quick-entry actions missing "${label}": ${checks.dietEntryActionsText}`);
      }
    }
  }

  if (failures.length > 0) {
    throw new Error(`Health visual QA failed for ${checks.expectedSection} at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const collectDailySummaryChecks = async (page) => page.evaluate(() => {
  const scene = document.querySelector('[data-testid="daily-summary-garden"]');
  const materials = [...document.querySelectorAll('[data-testid="daily-summary-card-material"]')];
  const materialStyles = materials.map((node) => window.getComputedStyle(node));
  const contentRows = [...document.querySelectorAll(
    '.daily-summary-focus-card__list-item, .daily-summary-goals-card__task-row, .daily-summary-goals-card__habit-row, .daily-summary-tomorrow-card__item',
  )];
  return {
    hasScene: Boolean(scene),
    generatedUiAssets: scene?.getAttribute('data-generated-ui-assets') ?? null,
    materialCount: materials.length,
    materialParentCount: materials.filter((node) => node.parentElement?.classList.contains('daily-summary-garden-panel__inner')).length,
    materialBackgroundImages: materialStyles.map((style) => style.backgroundImage),
    materialOpacities: materialStyles.map((style) => style.opacity),
    materialTextureOpacity: scene ? window.getComputedStyle(scene).getPropertyValue('--daily-summary-generated-card-texture-opacity').trim() : '',
    contentRowBackgroundImages: contentRows.map((node) => window.getComputedStyle(node).backgroundImage),
  };
});

const assertDailySummaryChecks = (checks, viewport) => {
  const failures = [];
  if (!checks.hasScene) failures.push('missing DailySummary garden scene');
  if (checks.generatedUiAssets !== 'daily-summary-material-pilot') {
    failures.push(`DailySummary material pilot marker changed: ${checks.generatedUiAssets}`);
  }
  if (checks.materialCount !== 6 || checks.materialParentCount !== 6) {
    failures.push(`DailySummary primary card material layers are incomplete: count=${checks.materialCount}, parents=${checks.materialParentCount}`);
  }
  if (checks.materialTextureOpacity !== '0.08') {
    failures.push(`DailySummary generated card texture opacity must be 0.08: ${checks.materialTextureOpacity}`);
  }
  if (checks.materialOpacities.some((opacity) => opacity !== '0.08')) {
    failures.push(`DailySummary material layer computed opacity changed: ${JSON.stringify(checks.materialOpacities)}`);
  }
  if (checks.materialBackgroundImages.some((background) => !String(background).includes('texture-health-glass-condensation-soft'))) {
    failures.push(`DailySummary material layer is missing the generated glass texture: ${JSON.stringify(checks.materialBackgroundImages)}`);
  }
  if (checks.contentRowBackgroundImages.some((background) => String(background).includes('texture-health-glass-condensation-soft'))) {
    failures.push('DailySummary content rows must not use the generated primary-card texture');
  }
  if (failures.length > 0) {
    throw new Error(`DailySummary visual QA failed at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const collectNotesJournalChecks = async (page) => page.evaluate(async () => {
  const rectFor = (node) => {
    const rect = node?.getBoundingClientRect();
    return rect
      ? {
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      : null;
  };
  const parsePx = (value) => {
    const parsed = Number.parseFloat(value ?? '');
    return Number.isFinite(parsed) ? parsed : null;
  };

  await new Promise((resolve) => window.setTimeout(resolve, 240));

  const scene = document.querySelector('[data-testid="notes-figma-scene"]');
  const sharedGreenhouseBackground = document.querySelector('[data-testid="lm-shared-greenhouse-background"]');
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  const appRoot = document.getElementById('root');
  const topbar = scene?.querySelector('.notes-topbar') ?? null;
  const shell = scene?.querySelector('.notes-shell') ?? null;
  const sidebar = scene?.querySelector('.notes-sidebar') ?? null;
  const editor = scene?.querySelector('.notes-editor') ?? null;
  const sceneStyle = scene ? window.getComputedStyle(scene) : null;
  const sharedStyle = sharedGreenhouseBackground
    ? window.getComputedStyle(sharedGreenhouseBackground)
    : null;
  const rootStyle = scene ? window.getComputedStyle(scene) : null;
  const topbarStyle = topbar ? window.getComputedStyle(topbar) : null;
  const sidebarStyle = sidebar ? window.getComputedStyle(sidebar) : null;
  const editorStyle = editor ? window.getComputedStyle(editor) : null;
  const shellRect = shell?.getBoundingClientRect() ?? null;
  const stoneOffset = sceneStyle
    ? parsePx(sceneStyle.paddingBottom)
      ?? parsePx(sceneStyle.getPropertyValue('--greenhouse-stone-top-offset'))
      ?? parsePx(sceneStyle.getPropertyValue('--notes-greenhouse-stone-top-offset'))
    : null;
  const bottomGap = shellRect ? Math.round(window.innerHeight - shellRect.bottom) : null;
  const editorContent = scene?.querySelector(
    ".notes-mdxeditor [class*='rootContentEditableWrapper'] > div:first-child",
  ) ?? scene?.querySelector('.notes-empty-card') ?? null;
  const treeRow = scene?.querySelector('.notes-tree-node-row') ?? null;
  const searchResult = scene?.querySelector('.notes-search-result') ?? null;
  const treeRowStyle = treeRow ? window.getComputedStyle(treeRow) : null;
  const searchResultStyle = searchResult ? window.getComputedStyle(searchResult) : null;
  const editorContentStyle = editorContent ? window.getComputedStyle(editorContent) : null;
  const sceneBeforeStyle = scene ? window.getComputedStyle(scene, '::before') : null;
  const sceneAfterStyle = scene ? window.getComputedStyle(scene, '::after') : null;

  return {
    hasSharedGreenhouseBackground: Boolean(sharedGreenhouseBackground),
    sharedBackgroundAsset: sharedGreenhouseBackground?.getAttribute('data-background-asset') ?? null,
    sharedBackgroundImage: sharedStyle?.backgroundImage ?? '',
    hasScene: Boolean(scene),
    sceneBackgroundSource: scene?.getAttribute('data-background-source') ?? null,
    sceneBackgroundAsset: scene?.getAttribute('data-background-asset') ?? null,
    sceneBackgroundImage: sceneStyle?.backgroundImage ?? '',
    sceneBeforeBackgroundImage: sceneBeforeStyle?.backgroundImage ?? '',
    sceneAfterBackgroundImage: sceneAfterStyle?.backgroundImage ?? '',
    sceneOverflowX: rootStyle?.overflowX ?? null,
    sceneOverflowY: rootStyle?.overflowY ?? null,
    sharedViewportBackgroundAsset: sharedGreenhouseBackground?.getAttribute('data-background-asset') ?? null,
    sharedViewportBackgroundImage: sharedStyle?.backgroundImage ?? '',
    viewportHasSharedClass: viewport?.classList.contains('lm-page-viewport--shared-greenhouse') ?? false,
    rootScrollHeight: appRoot?.scrollHeight ?? null,
    rootClientHeight: appRoot?.clientHeight ?? null,
    rootScrollWidth: appRoot?.scrollWidth ?? null,
    rootClientWidth: appRoot?.clientWidth ?? null,
    viewportScrollHeight: viewport?.scrollHeight ?? null,
    viewportClientHeight: viewport?.clientHeight ?? null,
    viewportScrollWidth: viewport?.scrollWidth ?? null,
    viewportClientWidth: viewport?.clientWidth ?? null,
    sceneScrollHeight: scene?.scrollHeight ?? null,
    sceneClientHeight: scene?.clientHeight ?? null,
    sceneScrollWidth: scene?.scrollWidth ?? null,
    sceneClientWidth: scene?.clientWidth ?? null,
    topbarBox: rectFor(topbar),
    shellBox: rectFor(shell),
    sidebarBox: rectFor(sidebar),
    editorBox: rectFor(editor),
    bottomGap,
    computedStoneOffset: stoneOffset,
    topbarBackdropFilter: topbarStyle?.backdropFilter || topbarStyle?.webkitBackdropFilter || '',
    sidebarBackdropFilter: sidebarStyle?.backdropFilter || sidebarStyle?.webkitBackdropFilter || '',
    editorBackdropFilter: editorStyle?.backdropFilter || editorStyle?.webkitBackdropFilter || '',
    topbarBackgroundImage: topbarStyle?.backgroundImage ?? '',
    sidebarBackgroundImage: sidebarStyle?.backgroundImage ?? '',
    editorBackgroundImage: editorStyle?.backgroundImage ?? '',
    topbarPlantCount: scene?.querySelectorAll('[data-testid="notes-figma-topbar-plant"]').length ?? 0,
    sidebarDecorCount: scene?.querySelectorAll('[data-testid="notes-figma-sidebar-bottom-decor"]').length ?? 0,
    editorDecorCount: scene?.querySelectorAll(
      '[data-testid="notes-figma-editor-title-plant"], [data-testid="notes-figma-editor-right-plant"], [data-testid="notes-figma-editor-bottom-strip"], [data-testid="notes-figma-editor-right-vine"], [data-testid="notes-figma-editor-terrarium"]',
    ).length ?? 0,
    treeRowBackdropFilter: treeRowStyle?.backdropFilter || treeRowStyle?.webkitBackdropFilter || '',
    searchResultBackdropFilter: searchResultStyle?.backdropFilter || searchResultStyle?.webkitBackdropFilter || '',
    editorContentBackdropFilter: editorContentStyle?.backdropFilter || editorContentStyle?.webkitBackdropFilter || '',
    editorContentBackgroundImage: editorContentStyle?.backgroundImage ?? '',
  };
});

const assertNotesJournalChecks = (checks, viewport, key) => {
  const failures = [];
  if (!checks.hasScene) failures.push(`missing ${key} scene`);
  if (checks.sceneBackgroundSource !== 'app-shared-greenhouse') {
    failures.push(`${key} scene background source is ${checks.sceneBackgroundSource}`);
  }
  if (checks.sceneBackgroundAsset !== 'daily-summary-garden/garden-ground.png') {
    failures.push(`${key} scene background asset is ${checks.sceneBackgroundAsset}`);
  }
  if (String(checks.sceneBackgroundImage ?? '').includes('mpjtg4m6-szdcp2g')) {
    failures.push(`${key} scene still draws old notes private background`);
  }
  if (String(checks.sceneBeforeBackgroundImage ?? '').includes('garden-ground')) {
    failures.push(`${key} scene root still draws the shared background through a local ::before layer`);
  }
  if (String(checks.sceneBeforeBackgroundImage ?? '').includes('mpjtg4m6-szdcp2g')) {
    failures.push(`${key} scene root ::before still draws old notes private background`);
  }
  if (String(checks.sceneAfterBackgroundImage ?? '').includes('linear-gradient')) {
    failures.push(`${key} scene root still has a local ::after gradient overlay`);
  }
  if (!checks.hasSharedGreenhouseBackground || !checks.viewportHasSharedClass) {
    failures.push(`${key} missing app shared greenhouse viewport background`);
  }
  if (checks.sharedViewportBackgroundAsset !== 'daily-summary-garden/garden-ground.png') {
    failures.push(`${key} shared background asset is ${checks.sharedViewportBackgroundAsset}`);
  }
  if (!String(checks.sharedViewportBackgroundImage ?? '').includes('garden-ground')) {
    failures.push(`${key} shared background image does not include garden-ground`);
  }
  if (!checks.topbarBox) failures.push(`${key} missing notes topbar`);
  if (!checks.shellBox) failures.push(`${key} missing notes shell`);
  if (!checks.sidebarBox) failures.push(`${key} missing notes sidebar`);
  if (!checks.editorBox) failures.push(`${key} missing notes editor`);
  if ((checks.rootScrollHeight ?? 0) > (checks.rootClientHeight ?? 0) + 2) {
    failures.push(`${key} document has vertical overflow: ${checks.rootScrollHeight}/${checks.rootClientHeight}`);
  }
  if ((checks.rootScrollWidth ?? 0) > (checks.rootClientWidth ?? 0) + 2) {
    failures.push(`${key} document has horizontal overflow: ${checks.rootScrollWidth}/${checks.rootClientWidth}`);
  }
  if ((checks.viewportScrollHeight ?? 0) > (checks.viewportClientHeight ?? 0) + 2) {
    failures.push(`${key} viewport has vertical overflow: ${checks.viewportScrollHeight}/${checks.viewportClientHeight}`);
  }
  if ((checks.viewportScrollWidth ?? 0) > (checks.viewportClientWidth ?? 0) + 2) {
    failures.push(`${key} viewport has horizontal overflow: ${checks.viewportScrollWidth}/${checks.viewportClientWidth}`);
  }
  if ((checks.sceneScrollHeight ?? 0) > (checks.sceneClientHeight ?? 0) + 2) {
    failures.push(`${key} scene has vertical overflow: ${checks.sceneScrollHeight}/${checks.sceneClientHeight}`);
  }
  if ((checks.sceneScrollWidth ?? 0) > (checks.sceneClientWidth ?? 0) + 2) {
    failures.push(`${key} scene has horizontal overflow: ${checks.sceneScrollWidth}/${checks.sceneClientWidth}`);
  }
  const expectedBottomGap = checks.computedStoneOffset ?? null;
  if (
    expectedBottomGap !== null
    && checks.bottomGap !== null
    && Math.abs(checks.bottomGap - expectedBottomGap) > 18
  ) {
    failures.push(`${key} shell bottom gap does not follow stone offset: gap=${checks.bottomGap}, offset=${expectedBottomGap}`);
  }
  if (!String(checks.topbarBackdropFilter ?? '').includes('blur')) {
    failures.push(`${key} topbar is not using glass blur`);
  }
  if (!String(checks.sidebarBackdropFilter ?? '').includes('blur')) {
    failures.push(`${key} sidebar is not using glass blur`);
  }
  if (!String(checks.editorBackdropFilter ?? '').includes('blur')) {
    failures.push(`${key} editor shell is not using glass blur`);
  }
  ['topbarBackgroundImage', 'sidebarBackgroundImage', 'editorBackgroundImage'].forEach((fieldName) => {
    const backgroundImage = String(checks[fieldName] ?? '');
    if (!backgroundImage.includes('condensation-mist') || !backgroundImage.includes('condensation-droplets')) {
      failures.push(`${key} ${fieldName} does not use greenhouse condensation textures`);
    }
  });
  if (checks.topbarPlantCount < 1 || checks.sidebarDecorCount < 3 || checks.editorDecorCount < 5) {
    failures.push(`${key} notes runtime decoration assets are incomplete: top=${checks.topbarPlantCount}, side=${checks.sidebarDecorCount}, editor=${checks.editorDecorCount}`);
  }
  if (String(checks.treeRowBackdropFilter ?? '').includes('blur')) {
    failures.push(`${key} tree rows must not be glassed`);
  }
  if (String(checks.searchResultBackdropFilter ?? '').includes('blur')) {
    failures.push(`${key} search results must not be glassed`);
  }
  if (String(checks.editorContentBackdropFilter ?? '').includes('blur')) {
    failures.push(`${key} editor content must not be glassed`);
  }
  if (String(checks.editorContentBackgroundImage ?? '').includes('condensation')) {
    failures.push(`${key} editor content must not use condensation textures`);
  }

  if (failures.length > 0) {
    throw new Error(`Notes/Journal visual QA failed for ${key} at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const collectProjectCompanionChecks = async (page, key) => page.evaluate(async (targetKey) => {
  const rectFor = (node) => {
    const rect = node?.getBoundingClientRect();
    return rect
      ? {
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      : null;
  };
  const overflowFor = (node) => {
    if (!node) return null;
    const style = window.getComputedStyle(node);
    return {
      testId: node.getAttribute('data-testid') ?? null,
      className: typeof node.className === 'string' ? node.className : '',
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    };
  };
  const scene = document.querySelector('[data-testid="project-companion-page"]');
  const header = document.querySelector('[data-testid="project-companion-scene-header"]');
  const content = scene?.querySelector('.project-companion-page__content') ?? null;
  const progressScene = document.querySelector('[data-testid="project-companion-progress-view"]');
  const habitScene = document.querySelector('[data-testid="habit-tracker-figma-scene"]');
  const countdownScene = document.querySelector('[data-testid="countdown-timer-figma-scene"]');
  const activeScene = targetKey === 'project-companion-progress'
    ? progressScene
    : targetKey === 'project-companion-habits' ? habitScene : countdownScene;
  const activeSectionShell = activeScene?.closest('.project-companion-page__section-motion') ?? null;
  const habitInner = habitScene?.querySelector('.habit-tracker-scene__inner') ?? null;
  const habitMain = habitScene?.querySelector('.habit-tracker-scene__main-panel') ?? null;
  const habitSide = habitScene?.querySelector('.habit-tracker-scene__side-column') ?? null;
  const habitCalendarPanel = habitScene?.querySelector('.habit-tracker-scene__calendar-panel') ?? null;
  const habitOverviewPanel = habitScene?.querySelector('.habit-tracker-scene__overview-panel') ?? null;
  const habitCalendarDays = [...(habitScene?.querySelectorAll('.habit-tracker-scene__calendar-grid .day') ?? [])];
  const habitButtons = [...(habitScene?.querySelectorAll('button') ?? [])];
  const countdownFeature = countdownScene?.querySelector('.countdown-timer-scene__feature-card, .countdown-timer-scene__empty-card') ?? null;
  const countdownRecords = countdownScene?.querySelector('.countdown-timer-scene__records-panel') ?? null;
  const countdownButtons = [...(countdownScene?.querySelectorAll('button') ?? [])];
  const countdownNewButton = countdownScene?.querySelector('.countdown-timer-scene__new-button') ?? null;
  const progressProjects = progressScene?.querySelector('[data-testid="project-companion-progress-projects"]') ?? null;
  const progressRecords = progressScene?.querySelector('[data-testid="project-companion-progress-record-flow"]') ?? null;
  const workspaceNodes = targetKey === 'project-companion-progress'
    ? [progressScene]
    : targetKey === 'project-companion-habits'
    ? [habitMain, habitSide]
    : [countdownFeature, countdownRecords];
  const workspaceRects = workspaceNodes.map(rectFor).filter(Boolean);
  const workspaceBottom = workspaceRects.length > 0 ? Math.max(...workspaceRects.map((rect) => rect.bottom)) : null;
  const sceneStyle = scene ? window.getComputedStyle(scene) : null;
  const contentStyle = content ? window.getComputedStyle(content) : null;
  const headerStyle = header ? window.getComputedStyle(header) : null;
  const activeStyle = activeScene ? window.getComputedStyle(activeScene) : null;
  const activeSectionShellStyle = activeSectionShell ? window.getComputedStyle(activeSectionShell) : null;
  const innerStyle = habitInner ? window.getComputedStyle(habitInner) : null;
  const primaryShell = targetKey === 'project-companion-progress'
    ? progressProjects
    : targetKey === 'project-companion-habits' ? habitMain : countdownFeature;
  const primaryShellStyle = primaryShell ? window.getComputedStyle(primaryShell) : null;
  const recordsShell = targetKey === 'project-companion-progress' ? progressRecords : countdownRecords;
  const recordsShellStyle = recordsShell ? window.getComputedStyle(recordsShell) : null;
  const headerTextureStyle = header ? window.getComputedStyle(header, '::before') : null;
  const innerTextureStyle = habitInner ? window.getComputedStyle(habitInner, '::before') : null;
  const primaryTextureStyle = primaryShell
    ? window.getComputedStyle(primaryShell, targetKey === 'project-companion-countdowns' ? '::after' : '::before')
    : null;
  const recordsTextureStyle = recordsShell
    ? window.getComputedStyle(recordsShell, targetKey === 'project-companion-countdowns' ? '::before' : '::before')
    : null;
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  const root = document.getElementById('root');
  const scrollCandidates = [
    root,
    viewport,
    scene,
    content,
    activeScene,
    habitInner,
    habitMain,
    habitSide,
    countdownFeature,
    countdownRecords,
    progressProjects,
    progressRecords,
  ].map(overflowFor).filter(Boolean);
  const allowedScrollSelectors = [
    '.project-companion-progress-view__projects',
    '.project-companion-progress-view__record-list',
    '.habit-tracker-scene__habit-list',
    '.habit-tracker-scene__manage',
    '.countdown-timer-scene__records-inner',
  ];
  const allowedScrollNodes = allowedScrollSelectors
    .map((selector) => activeScene?.querySelector(selector))
    .filter(Boolean)
    .map(overflowFor)
    .filter(Boolean);
  const unexpectedScrollNodes = scrollCandidates.filter((item) => {
    const vertical = item.scrollHeight > item.clientHeight + 2;
    const horizontal = item.scrollWidth > item.clientWidth + 2;
    const allowsScroll = /(auto|scroll)/.test(`${item.overflowX} ${item.overflowY}`);
    return allowsScroll && (vertical || horizontal) && !allowedScrollSelectors.some((selector) => item.className.includes(selector.slice(1)));
  });
  const cards = targetKey === 'project-companion-progress'
    ? [...(progressScene?.querySelectorAll('.project-companion-progress-card') ?? [])]
    : targetKey === 'project-companion-habits'
    ? [...(habitScene?.querySelectorAll('.habit-tracker-scene__habit-card') ?? [])]
    : [...(countdownScene?.querySelectorAll('.countdown-timer-scene__record-card, .countdown-timer-scene__feature-card') ?? [])];
  const firstHabitCard = targetKey === 'project-companion-habits' ? cards[0] ?? null : null;
  const firstHabitCardStyle = firstHabitCard ? window.getComputedStyle(firstHabitCard) : null;
  const habitCardRegionSelectors = {
    art: '.habit-tracker-scene__habit-art',
    copy: '.habit-tracker-scene__habit-copy',
    streak: '.habit-tracker-scene__streak',
    week: '.habit-tracker-scene__week',
    complete: '.habit-tracker-scene__complete',
  };
  const firstHabitCardRegions = Object.fromEntries(Object.entries(habitCardRegionSelectors).map(([key, selector]) => (
    [key, rectFor(firstHabitCard?.querySelector(selector) ?? null)]
  )));
  const habitCardRegionCenters = Object.values(firstHabitCardRegions)
    .filter(Boolean)
    .map((rect) => (rect.top + rect.bottom) / 2);
  const habitCardCenterDelta = habitCardRegionCenters.length > 0
    ? Math.round(Math.max(...habitCardRegionCenters) - Math.min(...habitCardRegionCenters))
    : null;
  const habitCardColumnCount = firstHabitCardStyle
    ? firstHabitCardStyle.gridTemplateColumns.split(/\s+/).filter(Boolean).length
    : 0;
  const habitCardActionOverflow = cards.map((card) => {
    const action = card.querySelector('.habit-tracker-scene__complete');
    const cardRect = card.getBoundingClientRect();
    const actionRect = action?.getBoundingClientRect();
    return actionRect ? {
      cardRight: Math.round(cardRect.right),
      actionRight: Math.round(actionRect.right),
      rightOverflow: Math.round(actionRect.right - cardRect.right),
    } : null;
  }).filter((item) => item && item.rightOverflow > -1);
  const cardOverflow = cards.map((card) => {
    const parent = card.parentElement;
    const cardRect = card.getBoundingClientRect();
    const parentRect = parent?.getBoundingClientRect();
    return {
      className: typeof card.className === 'string' ? card.className : '',
      rightOverflow: parentRect ? Math.round(cardRect.right - parentRect.right) : null,
      leftOverflow: parentRect ? Math.round(parentRect.left - cardRect.left) : null,
    };
  }).filter((item) => (item.rightOverflow ?? 0) > 2 || (item.leftOverflow ?? 0) > 2);
  const styleBackground = (style) => style?.backgroundImage ?? style?.background ?? '';
  const styleBlur = (style) => style?.backdropFilter || style?.webkitBackdropFilter || '';
  const habitCalendarPanelRect = habitCalendarPanel?.getBoundingClientRect() ?? null;
  const visibleHabitCalendarDayCount = habitCalendarPanelRect
    ? habitCalendarDays.filter((day) => {
      const rect = day.getBoundingClientRect();
      return rect.width > 0
        && rect.height > 0
        && rect.top >= habitCalendarPanelRect.top - 1
        && rect.bottom <= habitCalendarPanelRect.bottom + 1;
    }).length
    : 0;
  const assetNames = [...(activeScene?.querySelectorAll('[data-figma-asset-name]') ?? [])]
    .map((node) => node.getAttribute('data-figma-asset-name'))
    .filter(Boolean);
  const headerAssetNames = [...(header?.querySelectorAll('[data-figma-asset-name]') ?? [])]
    .map((node) => node.getAttribute('data-figma-asset-name'))
    .filter(Boolean);
  const assetMetrics = [...(activeScene?.querySelectorAll('img[data-figma-asset-name]') ?? [])].map((node) => {
    const rect = node.getBoundingClientRect();
    const owner = node.closest(
      '.habit-tracker-scene__habit-card, .habit-tracker-scene__main-panel, .habit-tracker-scene__side-panel, .countdown-timer-scene__record-card, .countdown-timer-scene__feature-card, .countdown-timer-scene__empty-card, .countdown-timer-scene__records-panel, .project-companion-progress-card, .project-companion-progress-view__projects, .project-companion-progress-view__records',
    ) ?? activeScene;
    const ownerRect = owner?.getBoundingClientRect();
    const style = window.getComputedStyle(node);
    const naturalWidth = node instanceof HTMLImageElement ? node.naturalWidth : 0;
    const naturalHeight = node instanceof HTMLImageElement ? node.naturalHeight : 0;
    const isDecorative = typeof node.className === 'string'
      && /feature-decor|calendar-plaque|empty-decor|overview-decor|projects-decor/.test(node.className);
    return {
      assetName: node.getAttribute('data-figma-asset-name'),
      testId: node.getAttribute('data-testid'),
      objectFit: style.objectFit,
      rect: rectFor(node),
      naturalWidth,
      naturalHeight,
      ownerRect: rectFor(owner),
      contained: Boolean(ownerRect)
        && rect.left >= ownerRect.left - 2
        && rect.right <= ownerRect.right + 2
        && rect.top >= ownerRect.top - 2
        && rect.bottom <= ownerRect.bottom + 2,
      aspectDelta: isDecorative && naturalWidth > 0 && naturalHeight > 0 && rect.width > 0 && rect.height > 0
        ? Math.abs((rect.width / rect.height) - (naturalWidth / naturalHeight))
        : null,
    };
  });
  const countdownDecorators = countdownFeature
    ? [...countdownFeature.querySelectorAll('[data-testid^="countdown-feature-"]')]
      .filter((node) => !node.matches('[data-testid="countdown-feature-card"], [data-testid="countdown-feature-calendar-plaque"]'))
    : [];
  const countdownContentAnchors = countdownFeature
    ? [...countdownFeature.querySelectorAll('.countdown-timer-scene__feature-copy, .countdown-timer-scene__calendar-plaque, .countdown-timer-scene__motto')]
    : [];
  const intersects = (left, right) => {
    const a = left.getBoundingClientRect();
    const b = right.getBoundingClientRect();
    return a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
      && a.left < b.right - 2
      && a.right > b.left + 2
      && a.top < b.bottom - 2
      && a.bottom > b.top + 2;
  };
  const countdownDecorationCollisions = countdownDecorators.flatMap((decor) => countdownContentAnchors
    .filter((anchor) => intersects(decor, anchor))
    .map((anchor) => ({
      decor: decor.getAttribute('data-testid'),
      content: anchor.className,
    })));

  return {
    targetKey,
    hasScene: Boolean(scene),
    hasHeader: Boolean(header),
    hasContent: Boolean(content),
    hasActiveScene: Boolean(activeScene),
    headerBox: rectFor(header),
    contentBox: rectFor(content),
    activeSceneBox: rectFor(activeScene),
    activeSectionShellBackgroundImage: activeSectionShellStyle?.backgroundImage ?? '',
    activeSectionShellBorderTopWidth: activeSectionShellStyle?.borderTopWidth ?? '',
    activeSectionShellBoxShadow: activeSectionShellStyle?.boxShadow ?? '',
    activeSectionShellBackdropFilter: styleBlur(activeSectionShellStyle),
    workspaceRects,
    workspaceBottom,
    workspaceBottomGap: workspaceBottom === null ? null : Math.round(window.innerHeight - workspaceBottom),
    computedStoneOffset: contentStyle ? Number.parseFloat(contentStyle.paddingBottom) || null : null,
    headerBackgroundImage: styleBackground(headerStyle),
    headerBackdropFilter: styleBlur(headerStyle),
    headerTextureBackgroundImage: styleBackground(headerTextureStyle),
    headerTextureOpacity: headerTextureStyle?.opacity ?? '',
    innerBackgroundImage: styleBackground(innerStyle),
    innerBackdropFilter: styleBlur(innerStyle),
    innerTextureBackgroundImage: styleBackground(innerTextureStyle),
    innerTextureOpacity: innerTextureStyle?.opacity ?? '',
    primaryShellBackgroundImage: styleBackground(primaryShellStyle),
    primaryShellBackdropFilter: styleBlur(primaryShellStyle),
    primaryTextureBackgroundImage: styleBackground(primaryTextureStyle),
    primaryTextureOpacity: primaryTextureStyle?.opacity ?? '',
    recordsShellBackgroundImage: styleBackground(recordsShellStyle),
    recordsShellBackdropFilter: styleBlur(recordsShellStyle),
    recordsTextureBackgroundImage: styleBackground(recordsTextureStyle),
    recordsTextureOpacity: recordsTextureStyle?.opacity ?? '',
    sceneOverflow: overflowFor(scene),
    contentOverflow: overflowFor(content),
    viewportOverflow: overflowFor(viewport),
    rootOverflow: overflowFor(root),
    unexpectedScrollNodes,
    allowedScrollNodes,
    cardOverflow,
    habitCardLayout: firstHabitCard ? {
      cardBox: rectFor(firstHabitCard),
      regions: firstHabitCardRegions,
      gridTemplateAreas: firstHabitCardStyle?.gridTemplateAreas ?? '',
      gridTemplateColumns: firstHabitCardStyle?.gridTemplateColumns ?? '',
      gridTemplateRows: firstHabitCardStyle?.gridTemplateRows ?? '',
      columnCount: habitCardColumnCount,
      centerDelta: habitCardCenterDelta,
      actionOverflow: habitCardActionOverflow,
    } : null,
    activeSceneBackgroundImage: activeStyle?.backgroundImage ?? '',
    assetNames,
    headerAssetNames,
    assetMetrics,
    countdownDecorationCollisions,
    habitCalendarBox: rectFor(habitCalendarPanel),
    habitOverviewBox: rectFor(habitOverviewPanel),
    habitCalendarDayCount: habitCalendarDays.length,
    visibleHabitCalendarDayCount,
    hasProjectCompanionSegmentThumb: Boolean(document.querySelector('[data-testid="project-companion-section-switch-thumb"]')),
    hasHabitSegmentThumb: Boolean(habitScene?.querySelector('[data-testid="habit-tracker-view-tabs-thumb"]')),
    hasCountdownSegmentThumb: Boolean(countdownScene?.querySelector('[data-testid="countdown-timer-category-tabs-thumb"]')),
    hasHabitTipText: Boolean(habitScene?.textContent?.includes('小贴士')),
    hasHabitExpandButton: habitButtons.some((button) => button.textContent?.includes('全部展开')),
    hasHabitLegacyCalendarTitle: Boolean(habitScene?.querySelector('.habit-tracker-scene__calendar-title')),
    hasHabitCalendarControls: Boolean(habitScene?.querySelector('.habit-tracker-scene__calendar-controls')),
    hasCountdownExpectationStrip: Boolean(countdownScene?.textContent?.includes('每一个重要日子')),
    hasCountdownAllRecordsButton: countdownButtons.some((button) => button.textContent?.includes('查看全部记录')),
    countdownDeadActionLabels: countdownButtons
      .map((button) => button.getAttribute('aria-label') ?? button.textContent ?? '')
      .filter((label) => /^提醒|^更多/.test(label)),
    countdownNewButtonColor: countdownNewButton ? window.getComputedStyle(countdownNewButton).color : '',
  };
}, key);

const assertProjectCompanionChecks = (checks, viewport, key) => {
  const failures = [];
  const expectedStoneGap = viewport.height <= 900
    ? Math.min(134, Math.max(112, viewport.height * 0.13))
    : Math.min(168, Math.max(124, viewport.height * 0.145));
  if (!checks.hasScene || !checks.hasHeader || !checks.hasContent || !checks.hasActiveScene) {
    failures.push(`${key} is missing the shared scene/header/content/active scene`);
  }
  if (checks.workspaceBottomGap === null || Math.abs(checks.workspaceBottomGap - expectedStoneGap) > 8) {
    failures.push(`${key} workspace bottom gap is ${checks.workspaceBottomGap}, expected ${Math.round(expectedStoneGap)}`);
  }
  if (checks.headerBox && checks.contentBox) {
    if (checks.headerBox.width > 1500 || checks.contentBox.width > 1500) {
      failures.push(`${key} stage is wider than 1500px: header=${checks.headerBox.width}, content=${checks.contentBox.width}`);
    }
    if (Math.abs(checks.headerBox.left - checks.contentBox.left) > 2 || Math.abs(checks.headerBox.right - checks.contentBox.right) > 2) {
      failures.push(`${key} header/content edges are not aligned: header=${JSON.stringify(checks.headerBox)}, content=${JSON.stringify(checks.contentBox)}`);
    }
  }
  const glassFields = [
    'headerTextureBackgroundImage',
    'primaryTextureBackgroundImage',
  ];
  for (const field of glassFields) {
    const value = String(checks[field] ?? '');
    if (!value.includes('condensation-mist') || !value.includes('condensation-streaks')) {
      failures.push(`${key} ${field} lacks shared condensation textures: ${value}`);
    }
  }
  const textureOpacityFields = [
    'headerTextureOpacity',
    'primaryTextureOpacity',
  ];
  for (const field of textureOpacityFields) {
    const opacity = Number.parseFloat(checks[field]);
    if (!Number.isFinite(opacity) || opacity <= 0 || opacity > 0.3) {
      failures.push(`${key} ${field} must keep condensation texture opacity between 0 and 0.3: ${checks[field]}`);
    }
  }
  if (String(checks.primaryShellBackgroundImage ?? '').includes('condensation-')) {
    failures.push(`${key} primary shell must separate condensation textures from its base background`);
  }
  const blurFields = [
    'headerBackdropFilter',
    'primaryShellBackdropFilter',
  ];
  for (const field of blurFields) {
    if (!String(checks[field] ?? '').includes('blur')) failures.push(`${key} ${field} lacks glass blur`);
  }
  if (String(checks.activeSectionShellBackgroundImage ?? '') !== 'none'
    || String(checks.activeSectionShellBorderTopWidth ?? '') !== '0px'
    || String(checks.activeSectionShellBoxShadow ?? '') !== 'none'
    || !['', 'none'].includes(String(checks.activeSectionShellBackdropFilter ?? ''))) {
    failures.push(`${key} active section shell must remain transparent: ${JSON.stringify({
      backgroundImage: checks.activeSectionShellBackgroundImage,
      borderTopWidth: checks.activeSectionShellBorderTopWidth,
      boxShadow: checks.activeSectionShellBoxShadow,
      backdropFilter: checks.activeSectionShellBackdropFilter,
    })}`);
  }
  if (key === 'project-companion-habits') {
    if (String(checks.innerBackgroundImage ?? '') !== 'none'
      || String(checks.innerTextureBackgroundImage ?? '').includes('condensation-')
      || !['', 'none'].includes(String(checks.innerBackdropFilter ?? ''))) {
      failures.push(`${key} inner layout shell must not render a glass card: ${JSON.stringify({
        backgroundImage: checks.innerBackgroundImage,
        textureBackgroundImage: checks.innerTextureBackgroundImage,
        backdropFilter: checks.innerBackdropFilter,
      })}`);
    }
    const calendarHeight = checks.habitCalendarBox?.height ?? 0;
    const overviewHeight = checks.habitOverviewBox?.height ?? 0;
    const overviewBounds = viewport.height <= 900 && viewport.width <= 1280 ? [100, 128] : [140, 190];
    if (calendarHeight <= overviewHeight + 64) {
      failures.push(`${key} calendar must be materially taller than weekly overview: calendar=${calendarHeight}, overview=${overviewHeight}`);
    }
    if (overviewHeight < overviewBounds[0] || overviewHeight > overviewBounds[1]) {
      failures.push(`${key} weekly overview height ${overviewHeight} is outside its stable range ${overviewBounds.join('-')}`);
    }
  }
  if ((checks.unexpectedScrollNodes ?? []).length > 0) {
    failures.push(`${key} has unexpected outer scroll nodes: ${JSON.stringify(checks.unexpectedScrollNodes)}`);
  }
  if ((checks.cardOverflow ?? []).length > 0) {
    failures.push(`${key} has card overflow: ${JSON.stringify(checks.cardOverflow)}`);
  }
  const invalidAssetMetrics = (checks.assetMetrics ?? []).filter((item) => item.objectFit === 'fill' || !item.contained || (item.aspectDelta ?? 0) > 0.08);
  if (invalidAssetMetrics.length > 0) {
    failures.push(`${key} has stretched or out-of-bounds runtime artwork: ${JSON.stringify(invalidAssetMetrics)}`);
  }
  if ((checks.countdownDecorationCollisions ?? []).length > 0) {
    failures.push(`${key} feature artwork overlaps primary content: ${JSON.stringify(checks.countdownDecorationCollisions)}`);
  }
  if (key === 'project-companion-habits' && checks.visibleHabitCalendarDayCount !== checks.habitCalendarDayCount) {
    failures.push(`${key} clips calendar days: visible=${checks.visibleHabitCalendarDayCount}, total=${checks.habitCalendarDayCount}`);
  }
  if (!checks.hasProjectCompanionSegmentThumb) {
    failures.push(`${key} is missing the shared Project Companion segmented control thumb`);
  }
  if (key === 'project-companion-habits') {
    if (
      !checks.habitCardLayout
      || checks.habitCardLayout.columnCount !== 5
      || checks.habitCardLayout.gridTemplateAreas !== 'none'
      || checks.habitCardLayout.centerDelta === null
      || checks.habitCardLayout.centerDelta > 16
      || checks.habitCardLayout.actionOverflow.length > 0
    ) {
      failures.push(`${key} first habit card must keep its five regions on one aligned row: ${JSON.stringify(checks.habitCardLayout)}`);
    }
    if (!checks.hasHabitSegmentThumb) failures.push(`${key} is missing the habit segmented control thumb`);
    if (checks.hasHabitTipText) failures.push(`${key} should not render the habit tip strip`);
    if (checks.hasHabitExpandButton) failures.push(`${key} should not render the non-functional expand button`);
    if (checks.hasHabitLegacyCalendarTitle) failures.push(`${key} should move the month controls into the calendar heading`);
    if (!checks.hasHabitCalendarControls) failures.push(`${key} is missing real calendar heading controls`);
  }
  if (key === 'project-companion-countdowns') {
    if (!checks.hasCountdownSegmentThumb) failures.push(`${key} is missing the countdown segmented control thumb`);
    if (checks.hasCountdownExpectationStrip) failures.push(`${key} should not render the expectation placeholder strip`);
    if (checks.hasCountdownAllRecordsButton) failures.push(`${key} should not render the non-functional all-records button`);
    if ((checks.countdownDeadActionLabels ?? []).length > 0) {
      failures.push(`${key} should not render dead countdown action buttons: ${checks.countdownDeadActionLabels.join(', ')}`);
    }
    const countdownNewButtonColor = String(checks.countdownNewButtonColor ?? '').replace(/\s+/g, '');
    if (!['rgb(255,255,255)', 'rgba(255,255,255,1)', 'white'].includes(countdownNewButtonColor)) {
      failures.push(`${key} new countdown button text must be white: ${checks.countdownNewButtonColor}`);
    }
  }
  const requiredAssets = key === 'project-companion-progress'
    ? []
    : key === 'project-companion-habits'
    ? [
      'msx4i7d8-gn87uui.png',
      'msx4i7d8-xcfat1g.png',
      'msx4i7cs-q7kpwxx.svg',
    ]
    : [
      'msx4irt4-zrdkh69.svg',
      'msx4irtb-ypuarj6.png',
      'msx4irtb-z7dtq61.png',
      'msx4irtb-zh3qhst.png',
      'msx4irtb-ometmxz.png',
      'msx4irtb-5olkm5v.png',
      'msx4irtb-n7crii1.png',
      'msx4irtb-pbj86xe.png',
      'msx4irtb-9j8oz4c.png',
      'msx4irtb-s8rrevy.png',
      'msx4irtb-sgrhhp5.png',
    ];
  for (const assetName of requiredAssets) {
    if (!(checks.assetNames ?? []).includes(assetName)) failures.push(`${key} is missing Figma asset ${assetName}`);
  }
  const requiredHeaderAsset = key === 'project-companion-progress' || key === 'project-companion-habits'
    ? 'msx4i7d8-axxvsx2.png'
    : 'msx4irtb-veb0014.png';
  if (!(checks.headerAssetNames ?? []).includes(requiredHeaderAsset)) {
    failures.push(`${key} header is missing Figma asset ${requiredHeaderAsset}`);
  }
  const forbiddenAssets = key === 'project-companion-progress'
    ? []
    : key === 'project-companion-habits'
    ? ['msx4i7d8-gwmuqt7.png']
    : ['msx4irt4-m3nxmx3.png'];
  for (const assetName of forbiddenAssets) {
    if ((checks.assetNames ?? []).includes(assetName)) failures.push(`${key} must not render Figma asset ${assetName}`);
  }
  if (String(checks.activeSceneBackgroundImage ?? '').includes('msx4irt4-m3nxmx3')) {
    failures.push(`${key} must keep the shared App greenhouse background instead of the Figma full-page background`);
  }
  if (failures.length > 0) {
    throw new Error(`Project Companion visual QA failed at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const collectCalendarPaperChecks = async (page) => page.evaluate(() => {
  const scene = document.querySelector('[data-testid="calendar-paper-scene"]');
  const pageRoot = document.querySelector('[data-testid="calendar-paper-page"]');
  const toolbar = document.querySelector('[data-testid="calendar-paper-toolbar"]');
  const board = document.querySelector('[data-testid="calendar-paper-week-board"]');
  return {
    scenePresent: Boolean(scene),
    pagePresent: Boolean(pageRoot),
    toolbarPresent: Boolean(toolbar),
    weekBoardPresent: Boolean(board),
    sceneBackground: scene ? getComputedStyle(scene).backgroundColor : null,
    sharedBackgroundCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
    calendarImageCount: scene?.querySelectorAll('img').length ?? 0,
    calendarFigmaClassCount: scene?.querySelectorAll('[class*="calendar-figma-"]').length ?? 0,
  };
});

const assertCalendarPaperChecks = (checks, viewport) => {
  const failures = [];
  if (!checks.scenePresent || !checks.pagePresent || !checks.toolbarPresent || !checks.weekBoardPresent) {
    failures.push('paper scene, page, toolbar and week board must be present');
  }
  if (checks.sceneBackground !== 'rgb(251, 249, 246)') failures.push('scene must use the warm-white paper background');
  if (checks.sharedBackgroundCount !== 0) failures.push('Calendar must not inherit the shared greenhouse background');
  if (checks.calendarImageCount !== 0 || checks.calendarFigmaClassCount !== 0) failures.push('Calendar must not contain Figma artwork');
  if (failures.length > 0) {
    throw new Error(`Calendar paper QA failed at ${viewport.width}x${viewport.height}: ${failures.join(', ')}`);
  }
};

const captureViewport = async (page, target, viewport) => {
  await page.setViewportSize(viewport);
  await gotoPreview(page, target.query);
  const locator = page.getByTestId(target.testId);
  await locator.waitFor({ state: 'visible', timeout: 30_000 });

  const screenshotPath = path.join(outputDir, `${target.key}-${viewport.width}x${viewport.height}.png`);
  await page.screenshot({ path: screenshotPath, fullPage: false });

  const appShellChecks = await collectAppShellChecks(page);
  assertAppShellChecks(appShellChecks, viewport, target.usesSharedGreenhouse !== false);
  const focusChecks = target.key.startsWith('focus') ? await collectFocusChecks(page) : null;
  if (focusChecks) {
    assertFocusChecks(focusChecks, viewport);
  }
  const calendarPaperChecks = target.key === 'calendar'
    ? await collectCalendarPaperChecks(page)
    : null;
  if (calendarPaperChecks) {
    assertCalendarPaperChecks(calendarPaperChecks, viewport);
  }
  const taskManagerChecks = target.key === 'task-manager'
    ? await collectTaskManagerChecks(page, await readTaskManagerScrollContracts())
    : null;
  if (taskManagerChecks) {
    assertTaskManagerChecks(taskManagerChecks, viewport);
  }
  const statisticsChecks = target.key === 'statistics'
    ? await collectStatisticsChecks(page)
    : null;
  if (statisticsChecks) {
    assertStatisticsChecks(statisticsChecks, viewport);
  }
  const dailySummaryChecks = target.key === 'daily-summary'
    ? await collectDailySummaryChecks(page)
    : null;
  if (dailySummaryChecks) {
    assertDailySummaryChecks(dailySummaryChecks, viewport);
  }
  const healthChecks = target.key === 'health-sleep' || target.key === 'health-diet'
    ? await collectHealthChecks(page, target.key === 'health-sleep' ? 'sleep' : 'diet')
    : null;
  if (healthChecks) {
    assertHealthChecks(healthChecks, viewport);
  }
  const notesJournalChecks = target.key === 'notes' || target.key === 'journals'
    ? await collectNotesJournalChecks(page)
    : null;
  if (notesJournalChecks) {
    assertNotesJournalChecks(notesJournalChecks, viewport, target.key);
  }
  const projectCompanionChecks = target.key === 'project-companion-progress'
    || target.key === 'project-companion-habits'
    || target.key === 'project-companion-countdowns'
    ? await collectProjectCompanionChecks(page, target.key)
    : null;
  if (projectCompanionChecks) {
    assertProjectCompanionChecks(projectCompanionChecks, viewport, target.key);
  }

  metadata.push({
    target: target.key,
    viewport,
    width: viewport.width,
    height: viewport.height,
    scrollHeight: await page.evaluate(() => document.documentElement.scrollHeight),
    screenshotPath,
    appShellChecks,
    ...(calendarPaperChecks ? { calendarPaperChecks } : {}),
    ...(focusChecks ? { focusChecks } : {}),
    ...(taskManagerChecks ? { taskManagerChecks } : {}),
    ...(statisticsChecks ? { statisticsChecks } : {}),
    ...(dailySummaryChecks ? { dailySummaryChecks } : {}),
    ...(healthChecks ? { healthChecks } : {}),
    ...(notesJournalChecks ? { notesJournalChecks } : {}),
    ...(projectCompanionChecks ? { projectCompanionChecks } : {}),
  });
};

const captureExport = async (page, mode = 'normal') => {
  await page.setViewportSize({ width: 1680, height: 1200 });
  const querySuffix = mode === 'long' ? '&long=1' : mode === 'ultra-long' ? '&long=2' : '';
  await gotoPreview(page, `lmVisualPreview=daily-summary-export${querySuffix}`);

  const preview = page.getByTestId('daily-summary-export-preview');
  await preview.waitFor({ state: 'visible', timeout: 30_000 });

  const exportRoot = page.locator('#daily-summary-export');
  await exportRoot.waitFor({ state: 'visible', timeout: 30_000 });

  const box = await exportRoot.boundingBox();
  const details = await exportRoot.evaluate((element) => {
    const mainBackground = element.querySelector('[data-testid="daily-summary-export-main-background"]');
    const topMaterial = element.querySelector('[data-testid="daily-summary-export-top-material"]');
    const bottomMaterial = element.querySelector('[data-testid="daily-summary-export-bottom-material"]');
    const posterBackground = element.querySelector('[data-testid="daily-summary-export-poster-background"]');
    const topBackground = element.querySelector('[data-testid="daily-summary-export-top-background"]');
    const middleBackground = element.querySelector('[data-testid="daily-summary-export-middle-background"]');
    const bottomRegion = element.querySelector('[data-testid="daily-summary-export-bottom-background-region"]');
    const bottomBackground = element.querySelector('[data-testid="daily-summary-export-bottom-background"]');
    const bottomArt = [...element.querySelectorAll('[data-testid="daily-summary-export-bottom-art"]')];
    const headingTitle = element.querySelector('.daily-summary-export__heading h1');
    const headingQuote = element.querySelector('.daily-summary-export__heading p');
    const bgLayer = element.querySelector('.daily-summary-export__bg');
    const firstCard = element.querySelector('.daily-summary-export-card');
    const firstRow = element.querySelector('.daily-summary-export-row');
    const journal = element.querySelector('.daily-summary-export-journal');
    const focusLegend = element.querySelector('[data-testid="daily-summary-export-focus-legend"]');
    const focusRecordsList = element.querySelector('[data-testid="daily-summary-export-focus-records-list"]');
    const focusRecordsIcon = element.querySelector('[data-section-id="focus-records"] .daily-summary-export-card__asset-icon');
    const focusDistributionIcon = element.querySelector('[data-section-id="focus-distribution"] .daily-summary-export-card__asset-icon');
    const footer = element.querySelector('.daily-summary-export__footer');
    const footerLogo = footer?.querySelector('img');
    const exportTime = footer?.querySelector('.daily-summary-export__export-time');
    const bottomDecor = element.querySelector('.daily-summary-export__bottom-decor');
    const cards = [...element.querySelectorAll('.daily-summary-export-card')];
    const sideDecor = element.querySelector('.daily-summary-export__side-decor');
    const rootRect = element.getBoundingClientRect();
    const rootHeight = Math.round(rootRect.height);
    const footerRect = footer?.getBoundingClientRect();
    const bottomDecorRect = bottomDecor?.getBoundingClientRect();
    const rectFor = (node) => {
      const rect = node?.getBoundingClientRect();
      return rect
        ? {
          left: Math.round(rect.left - rootRect.left),
          right: Math.round(rect.right - rootRect.left),
          top: Math.round(rect.top - rootRect.top),
          bottom: Math.round(rect.bottom - rootRect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        }
        : null;
    };
    const bottomArtDetails = bottomArt.map((node) => {
      const style = window.getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return {
        slice: node.getAttribute('data-bottom-art-slice'),
        source: node.getAttribute('data-bottom-art-source') ?? '',
        top: Math.round(rect.top - rootRect.top),
        bottom: Math.round(rect.bottom - rootRect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        bottomCss: style.bottom,
        backgroundImage: style.backgroundImage,
        backgroundPosition: style.backgroundPosition,
        backgroundSize: style.backgroundSize,
        zIndex: style.zIndex,
      };
    });
    const sideDecorRects = [...element.querySelectorAll('[data-testid="daily-summary-export-side-decor"]')]
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          anchor: node.getAttribute('data-decor-anchor') ?? '',
          left: Math.round(rect.left - rootRect.left),
          right: Math.round(rect.right - rootRect.left),
          width: Math.round(rect.width),
        };
      });
    const cardBottoms = cards
      .map((card) => Math.round(card.getBoundingClientRect().bottom - rootRect.top))
      .filter((value) => Number.isFinite(value));
    const cardRects = cards
      .map((card) => {
        const rect = card.getBoundingClientRect();
        return {
          left: Math.round(rect.left - rootRect.left),
          right: Math.round(rect.right - rootRect.left),
        };
      })
      .filter((rect) => Number.isFinite(rect.left) && Number.isFinite(rect.right));
    const rootHtml = element.innerHTML;

    return {
      scrollHeight: element.scrollHeight,
      scrollWidth: element.scrollWidth,
      rootHeight,
      mainBackground: rectFor(mainBackground),
      mainBackgroundSrc: mainBackground?.getAttribute('src') ?? '',
      mainBackgroundRole: mainBackground?.getAttribute('data-background-role') ?? '',
      mainBackgroundMode: mainBackground?.getAttribute('data-background-mode') ?? '',
      topMaterial: rectFor(topMaterial),
      topMaterialSrc: topMaterial?.getAttribute('src') ?? '',
      topMaterialRole: topMaterial?.getAttribute('data-material-role') ?? '',
      bottomMaterial: rectFor(bottomMaterial),
      bottomMaterialSrc: bottomMaterial?.getAttribute('src') ?? '',
      bottomMaterialRole: bottomMaterial?.getAttribute('data-material-role') ?? '',
      hasPosterBackground: Boolean(posterBackground),
      hasLegacyTopBackground: Boolean(topBackground),
      hasLegacyMiddleBackground: Boolean(middleBackground),
      hasBottomRegion: Boolean(bottomRegion),
      hasFullBottomBackground: Boolean(bottomBackground),
      bottomArtDetails,
      sideDecorOverflow: sideDecor ? window.getComputedStyle(sideDecor).overflow : null,
      sideDecorRects,
      headingTitleFontSize: headingTitle ? window.getComputedStyle(headingTitle).fontSize : null,
      headingQuoteFontSize: headingQuote ? window.getComputedStyle(headingQuote).fontSize : null,
      topFeatherHeight: bgLayer ? window.getComputedStyle(bgLayer, '::before').height : null,
      cardBackground: firstCard ? window.getComputedStyle(firstCard).backgroundColor : null,
      rowBackground: firstRow ? window.getComputedStyle(firstRow).backgroundColor : null,
      journalFontSize: journal ? window.getComputedStyle(journal).fontSize : null,
      hasFocusLegend: Boolean(focusLegend),
      focusRecordsGridColumns: focusRecordsList ? window.getComputedStyle(focusRecordsList).gridTemplateColumns : null,
      focusRecordsLayout: focusRecordsList?.getAttribute('data-focus-records-layout') ?? null,
      focusRecordsIconName: focusRecordsIcon?.getAttribute('data-asset-name') ?? null,
      focusDistributionIconName: focusDistributionIcon?.getAttribute('data-asset-name') ?? null,
      finalCardBottom: cardBottoms.length > 0 ? Math.max(...cardBottoms) : null,
      leftmostCardLeft: cardRects.length > 0 ? Math.min(...cardRects.map((rect) => rect.left)) : null,
      rightmostCardRight: cardRects.length > 0 ? Math.max(...cardRects.map((rect) => rect.right)) : null,
      footerTop: footerRect ? Math.round(footerRect.top - rootRect.top) : null,
      footerFontSize: footer ? window.getComputedStyle(footer).fontSize : null,
      footerLogoWidth: footerLogo ? Math.round(footerLogo.getBoundingClientRect().width) : null,
      exportTimeText: exportTime?.textContent?.trim() ?? '',
      exportTimeFontSize: exportTime ? window.getComputedStyle(exportTime).fontSize : null,
      bottomDecorTop: bottomDecorRect ? Math.round(bottomDecorRect.top - rootRect.top) : null,
      containsOriginalVerticalBackground: rootHtml.includes('ExportedImageBackground.png'),
      containsMainAppBackground: rootHtml.includes('daily-summary-garden') || rootHtml.includes('garden-ground'),
      containsGeneratedOn: rootHtml.includes('Generated on'),
    };
  });
  const scrollHeight = details.scrollHeight;

  if (!box || Math.round(box.width) !== 1600) {
    throw new Error(`DailySummaryExport width must be 1600px, got ${box?.width ?? 'missing'}`);
  }

  if (mode !== 'normal' && scrollHeight <= 2447) {
    throw new Error(`Long DailySummaryExport scrollHeight must exceed 2447px, got ${scrollHeight}`);
  }
  if (mode === 'ultra-long' && scrollHeight <= 8000) {
    throw new Error(`Ultra-long DailySummaryExport scrollHeight must exceed 8000px, got ${scrollHeight}`);
  }
  if (details.scrollWidth !== 1600) {
    throw new Error(`DailySummaryExport scrollWidth must stay at 1600px; overflow detected: ${details.scrollWidth}`);
  }
  if (details.containsMainAppBackground) {
    throw new Error('DailySummaryExport must not mix in DailySummaryGardenScene app background assets');
  }
  if (details.containsGeneratedOn) {
    throw new Error('DailySummaryExport footer must not restore English "Generated on" text');
  }
  if (!/^导出时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(details.exportTimeText)) {
    throw new Error(`DailySummaryExport footer must show Chinese export time, got "${details.exportTimeText}"`);
  }
  if (!details.containsOriginalVerticalBackground) {
    throw new Error('DailySummaryExport must keep the original vertical ExportedImageBackground.png backdrop');
  }
  if (!details.mainBackgroundSrc.includes('ExportedImageBackground.png')) {
    throw new Error(`DailySummaryExport main background is not the original vertical image: ${details.mainBackgroundSrc}`);
  }
  if (
    details.mainBackgroundRole !== 'original-vertical-export-background'
    || details.mainBackgroundMode !== 'cover-fixed-canvas-width'
  ) {
    throw new Error(
      `DailySummaryExport background contract is invalid: role=${details.mainBackgroundRole}, mode=${details.mainBackgroundMode}`,
    );
  }
  if (!details.mainBackground || details.mainBackground.top !== 0 || details.mainBackground.width !== 1600 || details.mainBackground.height !== details.rootHeight) {
    throw new Error(`DailySummaryExport main background must cover the 1600px canvas: ${JSON.stringify(details.mainBackground)}`);
  }
  if (!details.topMaterialSrc.includes('mpjtpwxv-l35etev.svg')) {
    throw new Error(`DailySummaryExport must keep the top Figma material overlay: ${details.topMaterialSrc}`);
  }
  if (details.topMaterialRole !== 'export-top-foliage-material') {
    throw new Error(`DailySummaryExport top material role is invalid: ${details.topMaterialRole}`);
  }
  if (
    !details.topMaterial
    || details.topMaterial.left !== 350
    || details.topMaterial.right !== 1600
    || details.topMaterial.top !== 0
    || details.topMaterial.width !== 1250
    || details.topMaterial.height !== 520
  ) {
    throw new Error(`DailySummaryExport top material must stay inside the 1600px canvas: ${JSON.stringify(details.topMaterial)}`);
  }
  if (!details.bottomMaterialSrc.includes('mpjtpwxv-y0abchs.png')) {
    throw new Error(`DailySummaryExport must keep the bottom Figma material overlay: ${details.bottomMaterialSrc}`);
  }
  if (details.bottomMaterialRole !== 'export-bottom-botanical-material') {
    throw new Error(`DailySummaryExport bottom material role is invalid: ${details.bottomMaterialRole}`);
  }
  if (
    !details.bottomMaterial
    || details.bottomMaterial.left !== 0
    || details.bottomMaterial.right !== 1600
    || details.bottomMaterial.bottom !== details.rootHeight
    || details.bottomMaterial.width !== 1600
    || details.bottomMaterial.height !== 1003
  ) {
    throw new Error(`DailySummaryExport bottom material must stay inside the 1600px canvas: ${JSON.stringify(details.bottomMaterial)}`);
  }
  if (details.hasPosterBackground || details.hasLegacyTopBackground || details.hasLegacyMiddleBackground || details.hasBottomRegion) {
    throw new Error(
      `DailySummaryExport must not mix extra poster/background regions: poster=${details.hasPosterBackground}, top=${details.hasLegacyTopBackground}, middle=${details.hasLegacyMiddleBackground}, bottomRegion=${details.hasBottomRegion}`,
    );
  }
  if (details.hasFullBottomBackground) {
    throw new Error('DailySummaryExport must not render the full-width bottom PNG overlay');
  }
  if (
    details.headingTitleFontSize !== '88px'
    || details.headingQuoteFontSize !== '44px'
    || details.topFeatherHeight !== '1350px'
  ) {
    throw new Error(
      `DailySummaryExport title/feather contract changed: title=${details.headingTitleFontSize}, quote=${details.headingQuoteFontSize}, feather=${details.topFeatherHeight}`,
    );
  }
  if (
    details.cardBackground !== 'rgba(244, 248, 218, 0.9)'
    || details.rowBackground !== 'rgba(248, 251, 229, 0.78)'
  ) {
    throw new Error(
      `DailySummaryExport card tone must stay yellow-green: card=${details.cardBackground}, row=${details.rowBackground}`,
    );
  }
  if (details.journalFontSize !== '36px') {
    throw new Error(`DailySummaryExport journal body font must be enlarged to 36px, got ${details.journalFontSize}`);
  }
  if (details.hasFocusLegend) {
    throw new Error('DailySummaryExport focus records must not render duplicated legend chips');
  }
  if (details.focusRecordsLayout !== 'two-column' || (details.focusRecordsGridColumns ?? '').split(' ').length < 2) {
    throw new Error(`DailySummaryExport focus records must use two columns: ${details.focusRecordsGridColumns}`);
  }
  if (
    details.focusRecordsIconName !== 'mpjtpwxv-seqz5gs.svg'
    || details.focusDistributionIconName !== 'mpjtpwxv-cz5v00j.svg'
  ) {
    throw new Error(
      `DailySummaryExport focus icons changed: records=${details.focusRecordsIconName}, distribution=${details.focusDistributionIconName}`,
    );
  }
  if (
    details.footerFontSize !== '42px'
    || details.footerLogoWidth !== 44
    || details.exportTimeFontSize !== '30px'
  ) {
    throw new Error(
      `DailySummaryExport footer scale changed: font=${details.footerFontSize}, logo=${details.footerLogoWidth}, exportTime=${details.exportTimeFontSize}`,
    );
  }
  if (details.bottomArtDetails.length > 0) {
    throw new Error(`DailySummaryExport must not add cropped bottom-art layers over the original vertical background: ${JSON.stringify(details.bottomArtDetails)}`);
  }
  if (details.sideDecorOverflow !== 'hidden') {
    throw new Error(`DailySummaryExport side decor must clip inside the 1600px canvas, overflow=${details.sideDecorOverflow}`);
  }
  const overflowingSideDecor = details.sideDecorRects.find((rect) => rect.left < 0 || rect.right > 1600);
  if (overflowingSideDecor) {
    throw new Error(`DailySummaryExport side decor overflows the canvas: ${JSON.stringify(overflowingSideDecor)}`);
  }
  if (
    details.leftmostCardLeft === null
    || details.rightmostCardRight === null
    || details.leftmostCardLeft < 0
    || details.rightmostCardRight > 1600
  ) {
    throw new Error(
      `DailySummaryExport cards must stay inside the 1600px canvas: left=${details.leftmostCardLeft}, right=${details.rightmostCardRight}`,
    );
  }
  if (
    details.finalCardBottom !== null
    && details.footerTop !== null
    && details.footerTop <= details.finalCardBottom
  ) {
    throw new Error(
      `DailySummaryExport footer must follow the final section: footerTop=${details.footerTop}, finalCardBottom=${details.finalCardBottom}`,
    );
  }
  if (
    details.footerTop !== null
    && details.bottomDecorTop !== null
    && details.bottomDecorTop <= details.footerTop
  ) {
    throw new Error(
      `DailySummaryExport bottom decor must follow the footer: bottomDecorTop=${details.bottomDecorTop}, footerTop=${details.footerTop}`,
    );
  }

  const screenshotPath = path.join(
    outputDir,
    mode === 'long'
      ? 'daily-summary-export-long-1600.png'
      : mode === 'ultra-long'
        ? 'daily-summary-export-ultra-long-1600.png'
        : 'daily-summary-export-1600.png',
  );
  await exportRoot.screenshot({ path: screenshotPath });

  metadata.push({
    target:
      mode === 'long'
        ? 'daily-summary-export-long'
        : mode === 'ultra-long'
          ? 'daily-summary-export-ultra-long'
          : 'daily-summary-export',
    viewport: { width: 1680, height: 1200 },
    width: Math.round(box.width),
    height: Math.round(box.height),
    scrollHeight,
    screenshotPath,
    exportChecks: details,
  });
};

// Runs the real export pipeline (lazy component -> hidden host -> html2canvas ->
// fallback <a download>) and verifies the actual PNG artifact, which the DOM-only
// screenshots above never exercise.
const captureExportPipeline = async (page) => {
  await gotoPreview(page, 'lmVisualPage=daily-summary');

  const exportButton = page.getByTestId('daily-summary-export-button');
  await exportButton.waitFor({ state: 'visible', timeout: 30_000 });

  const downloadPromise = page.waitForEvent('download', { timeout: 90_000 });
  await exportButton.click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  if (!downloadPath) {
    throw new Error('Export pipeline produced no download file');
  }

  const pngBuffer = await readFile(downloadPath);
  if (pngBuffer.length < 24 || pngBuffer.readUInt32BE(0) !== 0x89504e47) {
    throw new Error('Exported file is not a PNG');
  }
  const headerWidth = pngBuffer.readUInt32BE(16);
  const headerHeight = pngBuffer.readUInt32BE(20);

  const dataUrl = `data:image/png;base64,${pngBuffer.toString('base64')}`;
  const pixels = await page.evaluate(async (src) => {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('export png failed to decode'));
      image.src = src;
    });
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = Math.min(image.height, 400);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 0) painted += 1;
    }
    return { width: image.width, height: image.height, painted };
  }, dataUrl);

  if (pixels.width !== headerWidth || pixels.height !== headerHeight) {
    throw new Error(
      `Exported PNG header/sampled size mismatch: ${headerWidth}x${headerHeight} vs ${pixels.width}x${pixels.height}`,
    );
  }
  if (headerWidth !== 3200) {
    throw new Error(`Expected 1600px export at scale 2, got width ${headerWidth}`);
  }
  if (pixels.painted === 0) {
    throw new Error('Exported PNG is blank (no painted pixels in the top sample)');
  }

  const outputPath = path.join(outputDir, 'export-daily-summary-real.png');
  await writeFile(outputPath, pngBuffer);
  metadata.push({
    target: 'export-pipeline-real',
    viewport: { width: 1680, height: 1200 },
    width: headerWidth,
    height: headerHeight,
    paintedTopSample: pixels.painted,
    screenshotPath: outputPath,
  });
  console.log(`Export pipeline check OK: ${headerWidth}x${headerHeight}, saved ${outputPath}`);
};

await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

try {
  if (checkExportOnly) {
    await captureExportPipeline(page);
  } else {
    if (!exportsOnly) {
      const activePageTargets = requestedTarget
        ? pageTargets.filter((target) => target.key === requestedTarget)
        : pageTargets;
      if (requestedTarget && activePageTargets.length === 0) {
        throw new Error(`Unknown visual QA target: ${requestedTarget}`);
      }

      for (const target of activePageTargets) {
        const targetViewports = target.key === 'project-companion-habits'
          ? [...viewports, projectCompanionHabitIntermediateViewport]
          : viewports;
        for (const viewport of targetViewports) {
          await captureViewport(page, target, viewport);
        }
      }

      if (!requestedTarget || requestedTarget.startsWith('focus')) {
        for (const target of focusZoomEquivalentTargets) {
          await captureViewport(page, target, target.viewport);
        }
      }
    }

    if (!skipExports && (!requestedTarget || requestedTarget === 'daily-summary-export')) {
      await captureExport(page, 'normal');
      await captureExport(page, 'long');
      await captureExport(page, 'ultra-long');
    }
  }

  await writeFile(
    path.join(outputDir, 'metadata.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
    'utf8',
  );
} finally {
  await browser.close();
}

console.log(`Wrote ${metadata.length} Figma greenhouse QA captures to ${outputDir}`);
