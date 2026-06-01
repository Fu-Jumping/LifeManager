import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1].replace(/\/$/, '')
  : 'http://127.0.0.1:5173';
const exportsOnly = args.includes('--exports-only');

const outputDir = path.resolve('artifacts/visual-qa/figma-greenhouse');
const viewports = [
  { width: 1920, height: 1080 },
  { width: 2048, height: 1216 },
  { width: 1180, height: 860 },
];

const pageTargets = [
  { key: 'calendar', query: 'lmVisualPage=calendar', testId: 'calendar-figma-scene' },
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
  await page.goto(`${baseUrl}/?${query}`, { waitUntil: 'networkidle' });
};

const collectFocusChecks = async (page) => {
  const baseChecks = await page.evaluate(() => {
    const scene = document.querySelector('[data-testid="focus-greenhouse-scene"]');
    const left = document.querySelector('[data-testid="focus-goal-card"]');
    const right = document.querySelector('[data-testid="focus-main-card"]');
    const sidePanel = document.querySelector('.focus-main-card__side-panel');
    const controls = document.querySelector('.focus-control-buttons');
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
    const sidePanelBox = sidePanel?.getBoundingClientRect();
    const controlsBox = controls?.getBoundingClientRect();
    const ringBox = ring?.getBoundingClientRect();
    const rightStyle = right ? window.getComputedStyle(right) : null;
    const rightBeforeStyle = right ? window.getComputedStyle(right, '::before') : null;
    const rightAfterStyle = right ? window.getComputedStyle(right, '::after') : null;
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
      mainCardBottomDelta: bottomDelta === null ? null : Math.round(bottomDelta),
      rightBorderRadius: rightStyle ? Math.round(Number.parseFloat(rightStyle.borderTopLeftRadius || '0')) : null,
      rightBackgroundAsset: right?.getAttribute('data-focus-background-asset') ?? null,
      rightBackgroundUsesFocusTimerImage: rightBackgroundImage.includes('focustimerbackground'),
      sidePanelContained,
      sidePanelBottomGap: sidePanelBox && rightBox ? Math.round(rightBox.bottom - sidePanelBox.bottom) : null,
      idleProgressValue: progress?.getAttribute('data-progress-value') ?? null,
      controlsBelowRing: controlsBox && ringBox ? controlsBox.top > ringBox.top + ringBox.height * 0.62 : false,
      rightCardBeforeBackdropFilter: rightBeforeStyle?.backdropFilter || rightBeforeStyle?.webkitBackdropFilter || '',
      rightCardAfterAnimationName: rightAfterStyle?.animationName ?? '',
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
    return result;
  });

  const collapseChecks = await page.evaluate(async () => {
    const right = document.querySelector('[data-testid="focus-main-card"]');
    const sidePanel = document.querySelector('[data-testid="focus-main-card-side-panel"]');
    const sideToggle = document.querySelector('.focus-main-card__side-toggle');
    const timerStage = document.querySelector('.focus-main-card__timer-stage');
    if (!(sideToggle instanceof HTMLElement)) return { canCollapse: false };

    sideToggle.click();
    await new Promise((resolve) => window.setTimeout(resolve, 120));

    const rightBox = right?.getBoundingClientRect();
    const timerStageBox = timerStage?.getBoundingClientRect();
    const collapsed = {
      canCollapse: true,
      mainState: right?.getAttribute('data-side-panel-state') ?? null,
      toggleExpanded: sideToggle.getAttribute('aria-expanded'),
      sidePanelHidden: sidePanel?.getAttribute('aria-hidden') ?? null,
      timerStageStillVisible: Boolean(
        timerStageBox
        && rightBox
        && timerStageBox.width > rightBox.width * 0.58
        && timerStageBox.height > 320,
      ),
    };

    sideToggle.click();
    await new Promise((resolve) => window.setTimeout(resolve, 120));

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
  const isFocusZoom90Equivalent = viewport.width === 2133 && viewport.height === 1200;
  const topRange = isFocusZoom90Equivalent
    ? { min: 60, max: 72 }
    : viewport.height >= 1100
      ? { min: 70, max: 80 }
      : viewport.height >= 1000
        ? { min: 66, max: 74 }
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
      `main cards top is outside the tightened range: leftTop=${checks.leftTop}, rightTop=${checks.rightTop}, range=${topRange.min}-${topRange.max}`,
    );
  }
  const bottomRange = isFocusZoom90Equivalent
    ? { min: 984, max: 996 }
    : viewport.height >= 1100
      ? { min: 998, max: 1010 }
      : viewport.height >= 1000
        ? { min: 864, max: 876 }
        : { min: 744, max: 754 };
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
  if (!checks.rightCardAfterAnimationName.includes('focusCardGrainShift')) {
    failures.push(`right focus card grain layer animation missing: ${checks.rightCardAfterAnimationName}`);
  }
  if (checks.topToolButtonCount !== 4) {
    failures.push(`top focus tool button count is ${checks.topToolButtonCount}`);
  }
  if (checks.topToolButtonBoxes?.length === 4) {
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
      failures.push('timer stage is not visible or wide enough after right side panel collapse');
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

const captureViewport = async (page, target, viewport) => {
  await page.setViewportSize(viewport);
  await gotoPreview(page, target.query);
  const locator = page.getByTestId(target.testId);
  await locator.waitFor({ state: 'visible', timeout: 30_000 });

  const screenshotPath = path.join(outputDir, `${target.key}-${viewport.width}x${viewport.height}.png`);
  await page.screenshot({ path: screenshotPath, fullPage: false });

  const focusChecks = target.key.startsWith('focus') ? await collectFocusChecks(page) : null;
  if (focusChecks) {
    assertFocusChecks(focusChecks, viewport);
  }

  metadata.push({
    target: target.key,
    viewport,
    width: viewport.width,
    height: viewport.height,
    scrollHeight: await page.evaluate(() => document.documentElement.scrollHeight),
    screenshotPath,
    ...(focusChecks ? { focusChecks } : {}),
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

await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

try {
  if (!exportsOnly) {
    for (const viewport of viewports) {
      for (const target of pageTargets) {
        await captureViewport(page, target, viewport);
      }
    }

    for (const target of focusZoomEquivalentTargets) {
      await captureViewport(page, target, target.viewport);
    }
  }

  await captureExport(page, 'normal');
  await captureExport(page, 'long');
  await captureExport(page, 'ultra-long');

  await writeFile(
    path.join(outputDir, 'metadata.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
    'utf8',
  );
} finally {
  await browser.close();
}

console.log(`Wrote ${metadata.length} Figma greenhouse QA captures to ${outputDir}`);
