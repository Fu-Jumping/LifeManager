import { chromium } from '@playwright/test';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/task-manager-paper/electron');
const isolatedDir = path.resolve(process.env.LM_PAPER_USER_DATA_DIR ?? '.design/task-manager-paper-userdata');
const cdpPort = process.env.LM_PAPER_CDP_PORT ?? '9334';
const reportPath = path.join(outDir, 'electron-check.json');
const marker = `Electron 纸面验收 ${Date.now()}`;
const views = [
  { key: 'table', label: '列表', selector: '[data-testid="task-manager-table-scroll"]' },
  { key: 'kanban', label: '看板', selector: '.task-manager-kanban' },
  { key: 'quadrant', label: '四象限', selector: '.task-manager-quadrant' },
  { key: 'calendar', label: '日历', selector: '.task-manager-calendar' },
  { key: 'gantt', label: '甘特图', selector: '[data-testid="task-manager-gantt-scroll-container"]' },
];
const report = {
  startedAt: new Date().toISOString(),
  isolatedDir,
  cdpPort,
  marker,
  checks: [],
  consoleErrors: [],
  pageErrors: [],
  failedHttpResponses: [],
  forbiddenRequests: [],
  screenshots: [],
};
await mkdir(outDir, { recursive: true });

const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[electron-paper-qa] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};
const step = (name, evidence = {}) => {
  report.steps ??= [];
  report.steps.push({ name, at: new Date().toISOString(), ...evidence });
  console.log(`[electron-paper-qa] ${name}`, JSON.stringify(evidence));
};

const parseDurationMs = (value) => {
  const match = String(value ?? '').trim().match(/^([\d.]+)(ms|s)$/);
  if (!match) return Number.NaN;
  return Number(match[1]) * (match[2] === 's' ? 1000 : 1);
};

const enterTaskManagerWithAnimationCapture = async (targetPage) => {
  const captureKey = '__lmPaperTaskManagerEntryAnimationCapture';
  await targetPage.evaluate((key) => {
    window[key]?.stop?.();
    const capture = { beforeClickScenePresent: false, samples: [], stop: null };
    window[key] = capture;
    const record = (phase) => {
      const scene = document.querySelector('[data-testid="task-manager-figma-scene"]');
      if (!scene || capture.samples.length >= 60) return;
      const style = getComputedStyle(scene);
      capture.samples.push({
        phase,
        at: performance.now(),
        computedAnimationName: style.animationName,
        computedAnimationDuration: style.animationDuration,
        computedOpacity: style.opacity,
        animations: scene.getAnimations().map((animation) => {
          const timing = animation.effect?.getComputedTiming?.();
          return {
            animationName: animation.animationName ?? null,
            durationMs: Number(timing?.duration),
            delayMs: Number(timing?.delay),
            playState: animation.playState,
            currentTime: Number(animation.currentTime),
          };
        }),
      });
    };
    capture.beforeClickScenePresent = Boolean(document.querySelector('[data-testid="task-manager-figma-scene"]'));
    record('before-click');
    const observer = new MutationObserver(() => record('dom-mutation'));
    observer.observe(document.body, { childList: true, subtree: true });
    let frame = 0;
    const tick = () => {
      record('animation-frame');
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    capture.stop = () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      record('after-click');
      const result = {
        beforeClickScenePresent: capture.beforeClickScenePresent,
        samples: capture.samples,
      };
      if (window[key] === capture) delete window[key];
      return result;
    };
  }, captureKey);

  await targetPage.getByTestId('sidebar-nav-2').click();
  await targetPage.getByTestId('task-manager-figma-scene').waitFor({ state: 'visible', timeout: 60_000 });
  await targetPage.waitForTimeout(60);
  return targetPage.evaluate((key) => window[key].stop(), captureKey);
};

const capturePlatformFonts = async (targetPage, targetContext, sampleText) => {
  const selector = '[data-testid="task-manager-table-row"] .task-manager-table-row__title';
  const session = await targetContext.newCDPSession(targetPage);
  try {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument', { depth: 0 });
    const { nodeIds } = await session.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
    let fontNode = null;
    for (const nodeId of nodeIds) {
      const { node } = await session.send('DOM.describeNode', { nodeId, depth: -1 });
      const visit = (candidate) => {
        if (fontNode) return;
        if (candidate.nodeType === 3 && candidate.nodeValue?.includes(sampleText)) {
          fontNode = { nodeId: candidate.nodeId, text: candidate.nodeValue };
          return;
        }
        for (const child of candidate.children ?? []) visit(child);
      };
      visit(node);
      if (fontNode) break;
    }
    if (!fontNode) throw new Error(`CDP 未找到 TaskManager 中文标题节点: ${sampleText}`);
    const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId: fontNode.nodeId });
    await targetPage.evaluate(() => document.fonts.ready);
    const documentFontsCheck = await targetPage.evaluate((text) => ({
      paperStack: document.fonts.check('15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif', text),
      oppoSans: document.fonts.check('15px "Segoe UI"', text),
      notoSansSC: document.fonts.check('15px "PingFang SC"', text),
      microsoftYaHei: document.fonts.check('15px "Microsoft YaHei"', text),
    }), sampleText);
    return {
      selector,
      node: fontNode,
      protocol: 'CSS.getPlatformFontsForNode',
      fonts: fonts.map((font) => ({
        familyName: font.familyName,
        postScriptName: font.postScriptName,
        isCustomFont: font.isCustomFont,
        glyphCount: font.glyphCount,
      })),
      documentFontsCheck,
    };
  } finally {
    await session.detach().catch(() => undefined);
  }
};

const dragMarkerToCompleted = async (targetPage, taskTitle) => {
  const todoColumn = targetPage.getByTestId('task-kanban-column-todo');
  const completedColumn = targetPage.getByTestId('task-kanban-column-completed');
  const completedScroll = targetPage.getByTestId('task-manager-kanban-column-scroll-completed');
  const sourceCard = todoColumn.locator('.task-manager-draggable-task-card--kanban').filter({ hasText: taskTitle });
  await sourceCard.waitFor({ state: 'visible', timeout: 30_000 });
  const draggableId = await sourceCard.getAttribute('data-rfd-draggable-id');
  const handle = sourceCard.locator('.task-manager-draggable-task-card__handle');
  const handleDraggableId = await handle.getAttribute('data-rfd-drag-handle-draggable-id');
  const initial = {
    todoMarkerCount: await sourceCard.count(),
    completedMarkerCount: await completedColumn.locator('.task-manager-draggable-task-card--kanban').filter({ hasText: taskTitle }).count(),
    draggableId,
    handleDraggableId,
    cardClass: await sourceCard.getAttribute('class'),
  };
  check('看板拖拽: marker 初始位于 todo 且使用真实拖拽契约', initial.todoMarkerCount === 1
    && initial.completedMarkerCount === 0
    && Boolean(draggableId)
    && handleDraggableId === draggableId, initial);
  if (initial.todoMarkerCount !== 1 || initial.completedMarkerCount !== 0 || !draggableId || handleDraggableId !== draggableId) {
    throw new Error(`marker 看板拖拽前置条件不满足: ${JSON.stringify(initial)}`);
  }

  await sourceCard.scrollIntoViewIfNeeded();
  await completedScroll.scrollIntoViewIfNeeded();
  await handle.scrollIntoViewIfNeeded();
  const sourceBox = await handle.boundingBox();
  const targetBox = await completedScroll.boundingBox();
  if (!sourceBox || !targetBox) throw new Error('看板拖拽缺少真实源/目标坐标');

  const sourcePoint = { x: sourceBox.x + sourceBox.width / 2, y: sourceBox.y + sourceBox.height / 2 };
  const targetPoint = {
    x: targetBox.x + Math.min(40, targetBox.width / 2),
    y: targetBox.y + Math.min(80, targetBox.height / 2),
  };
  let liveDrag = null;
  try {
    await targetPage.mouse.move(sourcePoint.x, sourcePoint.y);
    await targetPage.mouse.down();
    await targetPage.mouse.move(sourcePoint.x, sourcePoint.y - 8, { steps: 4 });
    await targetPage.waitForFunction(({ title, id }) => (
      [...document.querySelectorAll('.task-manager-draggable-task-card--clone')].some((card) => (
        card.getAttribute('data-rfd-draggable-id') === id
        && card.querySelector('.task-manager-task-card__title')?.textContent?.trim() === title
      ))
    ), { title: taskTitle, id: draggableId }, { timeout: 5_000 });
    await targetPage.mouse.move(sourcePoint.x + Math.min(80, (targetPoint.x - sourcePoint.x) / 2), sourcePoint.y - 8, { steps: 6 });
    await targetPage.mouse.move(targetPoint.x, targetPoint.y, { steps: 20 });
    await targetPage.waitForFunction(() => (
      document.querySelector('[data-testid="task-kanban-column-completed"]')?.classList.contains('task-manager-kanban__column--drag-over')
    ), undefined, { timeout: 5_000 });
    liveDrag = await targetPage.evaluate(({ title, id }) => {
      const cards = [...document.querySelectorAll('.task-manager-draggable-task-card--kanban')];
      const isMarker = (card) => card.querySelector('.task-manager-task-card__title')?.textContent?.trim() === title;
      return {
        cloneCount: cards.filter((card) => card.classList.contains('task-manager-draggable-task-card--clone')
          && card.getAttribute('data-rfd-draggable-id') === id && isMarker(card)).length,
        draggingCount: cards.filter((card) => card.classList.contains('task-manager-draggable-task-card--dragging')
          && card.getAttribute('data-rfd-draggable-id') === id && isMarker(card)).length,
        completedDragOver: document.querySelector('[data-testid="task-kanban-column-completed"]')
          ?.classList.contains('task-manager-kanban__column--drag-over'),
        handleDraggableId: [...document.querySelectorAll('[data-rfd-drag-handle-draggable-id]')]
          .find((node) => node.getAttribute('data-rfd-drag-handle-draggable-id') === id)
          ?.getAttribute('data-rfd-drag-handle-draggable-id'),
      };
    }, { title: taskTitle, id: draggableId });
    check('看板拖拽: 鼠标触发 hello-pangea/dnd clone 与完成列 drag-over', liveDrag.cloneCount === 1
      && liveDrag.draggingCount === 1
      && liveDrag.completedDragOver === true
      && liveDrag.handleDraggableId === draggableId, liveDrag);
    if (liveDrag.cloneCount !== 1 || liveDrag.draggingCount !== 1 || !liveDrag.completedDragOver) {
      throw new Error(`未观察到可靠拖拽活动: ${JSON.stringify(liveDrag)}`);
    }
  } catch (error) {
    check('看板拖拽: 鼠标触发 hello-pangea/dnd clone 与完成列 drag-over', false, {
      error: String(error?.stack ?? error), liveDrag,
    });
    throw error;
  } finally {
    await targetPage.mouse.up().catch(() => undefined);
  }

  const writebackStartedAt = Date.now();
  await targetPage.waitForFunction((title) => {
    const cards = [...document.querySelectorAll('.task-manager-draggable-task-card--kanban')];
    const markerCards = cards.filter((card) => card.querySelector('.task-manager-task-card__title')?.textContent?.trim() === title);
    return markerCards.length === 1
      && Boolean(markerCards[0].closest('[data-testid="task-kanban-column-completed"]'))
      && !markerCards[0].closest('[data-testid="task-kanban-column-todo"]');
  }, taskTitle, { timeout: 30_000 });
  const afterDrop = await targetPage.evaluate((title) => {
    const card = [...document.querySelectorAll('.task-manager-draggable-task-card--kanban')]
      .find((candidate) => candidate.querySelector('.task-manager-task-card__title')?.textContent?.trim() === title);
    return {
      draggableId: card?.getAttribute('data-rfd-draggable-id'),
      column: card?.closest('[data-testid^="task-kanban-column-"]')?.getAttribute('data-testid'),
      cloneCount: document.querySelectorAll('.task-manager-draggable-task-card--clone').length,
    };
  }, taskTitle);
  const evidence = { marker: taskTitle, source: 'todo', destination: 'completed', initial, liveDrag, afterDrop, writebackWaitMs: Date.now() - writebackStartedAt };
  check('看板拖拽: marker 经 saveTask IPC 写回完成列', afterDrop.draggableId === draggableId
    && afterDrop.column === 'task-kanban-column-completed'
    && afterDrop.cloneCount === 0, evidence);
  if (afterDrop.column !== 'task-kanban-column-completed') {
    throw new Error(`拖拽后 marker 未进入完成列: ${JSON.stringify(evidence)}`);
  }
  return evidence;
};

let browser;
let page;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const context = browser.contexts()[0];
  const pages = context.pages();
  page = pages.find((candidate) => candidate.url().startsWith('http://localhost:5173'))
    ?? pages.find((candidate) => candidate.url().startsWith('http'))
    ?? pages.find((candidate) => candidate.url().startsWith('file:'));
  if (!page) throw new Error('Electron app page not found');

  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // AntD 静态 message 在动态主题下的提示属于组件库已知的 console.error 级警告，不是应用错误。
    if (text.includes('[antd: message] Static function can not consume context')) return;
    report.consoleErrors.push(text);
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      report.failedHttpResponses.push({ status: response.status(), url: response.url() });
    }
  });
  page.on('request', (request) => {
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    if (/figma-greenhouse[\\/]task-manager/i.test(request.url())) {
      report.forbiddenRequests.push(request.url());
    }
  });

  const homePage = page.getByTestId('home-summary-page');
  if (!(await homePage.isVisible())) {
    await page.getByTestId('sidebar-nav-1').click();
  }
  await homePage.waitFor({ state: 'visible', timeout: 60_000 });
  await page.evaluate(() => localStorage.setItem('sidebarCollapsed', 'false'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  const entryAnimationCapture = await enterTaskManagerWithAnimationCapture(page);
  const targetAnimation = entryAnimationCapture.samples
    .flatMap((sample) => sample.animations)
    .find((animation) => animation.animationName === 'task-manager-paper-enter');
  const computedAnimationSample = entryAnimationCapture.samples.find((sample) => (
    sample.computedAnimationName.split(',').map((name) => name.trim()).includes('task-manager-paper-enter')
  ));
  const animationDurationMs = Number.isFinite(targetAnimation?.durationMs) && targetAnimation.durationMs >= 0
    ? targetAnimation.durationMs
    : parseDurationMs(computedAnimationSample?.computedAnimationDuration);
  const entryAnimation = {
    captureBeforeClickScenePresent: entryAnimationCapture.beforeClickScenePresent,
    captureSampleCount: entryAnimationCapture.samples.length,
    animationName: targetAnimation?.animationName
      ?? computedAnimationSample?.computedAnimationName?.split(',')[0]?.trim()
      ?? null,
    durationMs: animationDurationMs,
    computedAnimationName: computedAnimationSample?.computedAnimationName ?? null,
    computedAnimationDuration: computedAnimationSample?.computedAnimationDuration ?? null,
    observedAnimations: entryAnimationCapture.samples.flatMap((sample) => sample.animations),
    capture: entryAnimationCapture,
  };
  step('进入任务管理: 导航前后实际动画捕获', entryAnimation);
  check('进入任务管理: task-manager-paper-enter 动画不超过 300ms 且非 1800ms',
    entryAnimation.animationName === 'task-manager-paper-enter'
    && Number.isFinite(entryAnimation.durationMs)
    && entryAnimation.durationMs <= 300
    && entryAnimation.durationMs !== 1800,
    entryAnimation);

  const shell = await page.evaluate(() => {
    const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
    const surface = document.querySelector('[data-testid="lm-content-surface"]');
    const scene = document.querySelector('[data-testid="task-manager-figma-scene"]');
    const transition = document.querySelector('[data-testid="lm-page-transition-layer"]');
    return {
      viewportClasses: viewport?.className ?? '',
      surfaceClasses: surface?.className ?? '',
      sceneBackground: scene ? getComputedStyle(scene).backgroundColor : null,
      sceneMaterial: scene?.getAttribute('data-material'),
      sharedBackgroundCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
      transitionPageKey: transition?.getAttribute('data-page-key'),
      transitionPhase: transition?.getAttribute('data-transition-phase'),
      taskGreenhouseImages: [...document.querySelectorAll('[data-testid="task-manager-figma-scene"] img')]
        .map((image) => image.getAttribute('src'))
        .filter((source) => /figma-greenhouse[\\/]task-manager/i.test(source ?? '')),
    };
  });
  check('进入任务管理: 保留 scenic 且移除共享温室', shell.viewportClasses.includes('lm-page-viewport--scenic')
    && !shell.viewportClasses.includes('lm-page-viewport--shared-greenhouse')
    && shell.sharedBackgroundCount === 0
    && shell.surfaceClasses.includes('lm-content-surface--scenic'), shell);
  check('进入任务管理: 纸面材质与短过渡', shell.sceneBackground === 'rgb(251, 249, 246)'
    && shell.sceneMaterial === 'paper'
    && shell.transitionPageKey === '2'
    && shell.transitionPhase == null, shell);
  check('进入任务管理: 无温室素材引用', shell.taskGreenhouseImages.length === 0
    && report.forbiddenRequests.length === 0, { images: shell.taskGreenhouseImages, requests: report.forbiddenRequests });

  await page.setViewportSize({ width: 1220, height: 800 });
  await page.getByTestId('task-manager-top-band').getByRole('button', { name: '新建任务', exact: true }).click();
  const createModal = page.getByTestId('task-edit-paper-modal');
  await createModal.waitFor({ state: 'visible', timeout: 30_000 });
  await createModal.getByPlaceholder('请输入任务名称').fill(marker);
  await createModal.getByRole('button', { name: 'task-edit-submit', exact: true }).click();
  await createModal.waitFor({ state: 'hidden', timeout: 30_000 });
  const createdRow = page.getByTestId('task-manager-table-row').filter({ hasText: marker });
  await createdRow.waitFor({ state: 'visible', timeout: 30_000 });
  check('隔离 Electron: 新建任务 IPC 写入成功', await createdRow.count() === 1, { marker });

  const platformFonts = await capturePlatformFonts(page, context, marker);
  const allowedFontFamilies = /Segoe UI|PingFang SC|Microsoft YaHei/i;
  const forbiddenFontFamilies = ['nunito', 'arial'];
  const usedFontFamilies = platformFonts.fonts.map((font) => font.familyName);
  const forbiddenFontHits = usedFontFamilies.filter((familyName) => forbiddenFontFamilies.some((forbidden) => (
    familyName.trim().toLowerCase().includes(forbidden)
  )));
  const nonPaperFontHits = usedFontFamilies.filter((familyName) => !allowedFontFamilies.test(familyName));
  const platformFontsPassed = platformFonts.fonts.length > 0
    && platformFonts.fonts.every((font) => font.glyphCount > 0)
    && forbiddenFontHits.length === 0
    && nonPaperFontHits.length === 0;
  step('TaskManager 中文节点: CDP 平台字体实际命中', platformFonts);
  check('TaskManager 中文节点: 实际字体仅命中纸面字体且非 Nunito/Segoe UI/Arial', platformFontsPassed, {
    ...platformFonts,
    forbiddenFontHits,
    nonPaperFontHits,
    documentFontsCheckIsSupplementOnly: true,
  });
  if (!platformFontsPassed) {
    throw new Error(`TaskManager 中文平台字体证据不合格: ${JSON.stringify({ platformFonts, forbiddenFontHits, nonPaperFontHits })}`);
  }

  await page.getByRole('tab', { name: '看板', exact: true }).click();
  await page.locator('.task-manager-kanban').waitFor({ state: 'visible', timeout: 30_000 });
  const dragEvidence = await dragMarkerToCompleted(page, marker);
  step('看板 marker: 真实拖拽与 IPC 写回', dragEvidence);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForFunction(() => {
    const node = document.querySelector('#lm-boot-splash');
    return !node || getComputedStyle(node).display === 'none' || getComputedStyle(node).pointerEvents === 'none';
  }, undefined, { timeout: 60_000 });
  const bootBlocksReload = await page.evaluate(() => {
    const node = document.querySelector('#lm-boot-splash');
    return Boolean(node && node.isConnected && getComputedStyle(node).display !== 'none'
      && getComputedStyle(node).pointerEvents !== 'none');
  });
  check('隔离 Electron: 会话重载后启动遮罩退场', !bootBlocksReload, { bootBlocksReload });
  await page.getByTestId('sidebar-nav-2').click();
  await page.getByTestId('task-manager-figma-scene').waitFor({ state: 'visible', timeout: 60_000 });
  await page.getByRole('tab', { name: '看板', exact: true }).click();
  const persistedCompletedColumn = page.getByTestId('task-kanban-column-completed');
  const persistedTodoColumn = page.getByTestId('task-kanban-column-todo');
  await persistedCompletedColumn.waitFor({ state: 'visible', timeout: 30_000 });
  const persistedCompletedCard = persistedCompletedColumn.locator('.task-manager-draggable-task-card--kanban').filter({ hasText: marker });
  await persistedCompletedCard.waitFor({ state: 'visible', timeout: 30_000 });
  const persistedDrag = {
    marker,
    completedCount: await persistedCompletedCard.count(),
    todoCount: await persistedTodoColumn.locator('.task-manager-draggable-task-card--kanban').filter({ hasText: marker }).count(),
    draggableId: await persistedCompletedCard.getAttribute('data-rfd-draggable-id'),
  };
  check('隔离 Electron: 重载后真实拖拽状态经 DB 持久化在完成列', persistedDrag.completedCount === 1
    && persistedDrag.todoCount === 0
    && persistedDrag.draggableId === dragEvidence.initial.draggableId, persistedDrag);
  if (persistedDrag.completedCount !== 1 || persistedDrag.todoCount !== 0
    || persistedDrag.draggableId !== dragEvidence.initial.draggableId) {
    throw new Error(`重载后看板持久化证据不合格: ${JSON.stringify(persistedDrag)}`);
  }

  await page.getByTestId('sidebar-nav-7').click();
  await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForFunction(() => (
    document.querySelector('[data-testid="lm-page-viewport"]')?.classList.contains('lm-page-viewport--scenic')
    && document.querySelector('[data-testid="lm-page-transition-layer"]')?.getAttribute('data-transition-phase') == null
  ), undefined, { timeout: 60_000 });
  const paperScenicInheritance = await page.evaluate(() => {
    const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
    const transition = document.querySelector('[data-testid="lm-page-transition-layer"]');
    return {
      page: 'calendar-paper-scene',
      viewportClasses: viewport?.className ?? '',
      hasSharedGreenhouseClass: viewport?.classList.contains('lm-page-viewport--shared-greenhouse') ?? false,
      hasScenicClass: viewport?.classList.contains('lm-page-viewport--scenic') ?? false,
      sharedBackgroundCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
      transitionPageKey: transition?.getAttribute('data-page-key'),
      transitionPhase: transition?.getAttribute('data-transition-phase'),
    };
  });
  step('五视图验收前: 日历页为纸面满屏且无共享温室背景', paperScenicInheritance);
  // 温室拆除后过渡相位机已移除；「无温室过渡」当前合同是 data-transition-phase 属性缺席。
  check('五视图验收前: 所有页面均无共享温室背景回归', !paperScenicInheritance.hasSharedGreenhouseClass
    && paperScenicInheritance.hasScenicClass
    && paperScenicInheritance.sharedBackgroundCount === 0
    && paperScenicInheritance.transitionPageKey === '7'
    && paperScenicInheritance.transitionPhase == null, paperScenicInheritance);
  if (paperScenicInheritance.hasSharedGreenhouseClass || paperScenicInheritance.sharedBackgroundCount !== 0) {
    throw new Error(`共享温室背景回归: ${JSON.stringify(paperScenicInheritance)}`);
  }

  await page.getByTestId('sidebar-nav-2').click();
  await page.getByTestId('task-manager-figma-scene').waitFor({ state: 'visible', timeout: 60_000 });
  for (const view of views) {
    await page.getByRole('tab', { name: view.label, exact: true }).click();
    const target = page.locator(view.selector);
    await target.waitFor({ state: 'visible', timeout: 30_000 });
    const evidence = await page.evaluate(() => {
      const scene = document.querySelector('[data-testid="task-manager-figma-scene"]');
      const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
      const rect = scene?.getBoundingClientRect();
      return {
        sceneBackground: scene ? getComputedStyle(scene).backgroundColor : null,
        sceneWidth: rect?.width,
        sceneHeight: rect?.height,
        viewportOverflowY: viewport ? getComputedStyle(viewport).overflowY : null,
        horizontalClip: scene ? scene.scrollWidth > scene.clientWidth + 1 : true,
      };
    });
    check(`Electron 五视图: ${view.label}`, evidence.sceneBackground === 'rgb(251, 249, 246)'
      && evidence.viewportOverflowY === 'hidden'
      && !evidence.horizontalClip, evidence);
    const filename = `electron-${view.key}-1220x800.png`;
    const screenshotPath = path.join(outDir, filename);
    await page.screenshot({ path: screenshotPath, animations: 'disabled' });
    report.screenshots.push({ view: view.key, path: screenshotPath });
  }

  const databasePath = path.join(isolatedDir, 'lifemanager.db');
  let databaseEvidence = null;
  try {
    const info = await stat(databasePath);
    databaseEvidence = { path: databasePath, exists: true, size: info.size };
  } catch {
    databaseEvidence = { path: databasePath, exists: false };
  }
  check('隔离 Electron: 数据库位于指定目录', databaseEvidence.exists, databaseEvidence);
  check('隔离 Electron: 无页面错误', report.pageErrors.length === 0, report.pageErrors);
  check('隔离 Electron: 无控制台错误', report.consoleErrors.length === 0, report.consoleErrors);
  check('隔离 Electron: 全程无任务温室素材请求', report.forbiddenRequests.length === 0, report.forbiddenRequests);
} catch (error) {
  report.error = String(error?.stack ?? error);
  check('隔离 Electron: 执行完成', false, report.error);
  if (page && !page.isClosed()) {
    const failurePath = path.join(outDir, 'electron-failure.png');
    await page.screenshot({ path: failurePath }).catch(() => undefined);
    report.failureScreenshot = failurePath;
  }
} finally {
  report.finishedAt = new Date().toISOString();
  report.failedCheckCount = report.checks.filter((entry) => !entry.passed).length;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  await browser?.close().catch(() => undefined);
}

console.log(JSON.stringify({
  reportPath,
  checkCount: report.checks.length,
  failedCheckCount: report.failedCheckCount,
  consoleErrors: report.consoleErrors,
  pageErrors: report.pageErrors,
  failedHttpResponses: report.failedHttpResponses,
}, null, 2));
if (report.failedCheckCount > 0) process.exitCode = 1;
