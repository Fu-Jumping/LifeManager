import { _electron as electron } from 'playwright';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/l-shell-check');
const userDataDir = path.join(outDir, 'userdata');
const journalRoot = path.join(outDir, 'journals');
const reportPath = path.join(outDir, 'electron-check.json');

const report = {
  startedAt: new Date().toISOString(),
  anchorDate: new Date().toISOString().slice(0, 10),
  anchorWeekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date().getDay()],
  userDataDir,
  journalRoot,
  checks: [],
  screenshots: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
};

const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[l-shell-qa] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};

const capture = async (page, name) => {
  const filePath = path.join(outDir, name);
  await page.screenshot({ path: filePath, animations: 'disabled' });
  report.screenshots.push(filePath);
  return filePath;
};

const setColorMode = async (page, mode, theme = 'emerald') => {
  await page.evaluate(async ({ nextMode, nextTheme }) => {
    const db = await window.electronAPI.dbRead();
    await window.electronAPI.dbUpdate('settings', {
      ...db.settings,
      interface: {
        ...db.settings.interface,
        colorModePref: nextMode,
        themeAccent: nextTheme,
        themeTimeAuto: false,
      },
    });
  }, { nextMode: mode, nextTheme: theme });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForFunction(({ nextMode, nextTheme }) => (
    document.documentElement.getAttribute('data-color-mode') === nextMode
    && document.documentElement.getAttribute('data-theme') === nextTheme
  ), { nextMode: mode, nextTheme: theme }, { timeout: 30_000 });
  await page.waitForTimeout(300);
};

const seedData = async (page) => {
  await page.evaluate(async () => {
    const root = await window.notesAPI.getRoot();
    if (root) {
      const separator = root.includes('\\') ? '\\' : '/';
      const notePath = `${root}${separator}L型外壳验收笔记.md`;
      await window.notesAPI.create(notePath, 'file');
      await window.notesAPI.writeFile(notePath, [
        '# L型外壳验收笔记',
        '',
        '## 顶栏对称检查',
        '',
        '确认右栏文档大纲顶部内边距已收口为 14px，中栏标题栏左右对称。',
        '',
        '### 小节示例',
        '',
        '- 浅色与深色暖炭对比度清晰',
      ].join('\n'));
    }

    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (window.journalLibraryAPI?.upsertEntry) {
      await window.journalLibraryAPI.upsertEntry({
        date: today,
        lifeLog: [
          `# ${today} 日记`,
          '',
          '## 今日进度',
          '',
          '- 验证日记库侧栏、搜索按钮宽度与扁平工具栏一致。',
        ].join('\n'),
        showInLibrary: true,
      });
    }
  });
};

const inspectShell = (page) => page.evaluate(() => {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left * 10) / 10,
      top: Math.round(r.top * 10) / 10,
      right: Math.round(r.right * 10) / 10,
      bottom: Math.round(r.bottom * 10) / 10,
      width: Math.round(r.width * 10) / 10,
      height: Math.round(r.height * 10) / 10,
    };
  };
  const shell = document.querySelector('[data-testid="lm-app-shell"]');
  const titlebar = document.querySelector('[data-testid="lm-shell-titlebar"]');
  const sidebar = document.querySelector('[data-testid="lm-app-sidebar"]');
  const surface = document.querySelector('[data-testid="lm-content-surface"]');
  const brandText = document.querySelector('.lm-sidebar-brand-text');
  const collapseBtn = document.querySelector('[data-testid="sidebar-collapse-toggle"]');
  const settingsBtn = document.querySelector('.lm-sidebar-settings-button');
  const colorModeBtn = document.querySelector('[data-testid="sidebar-color-mode-toggle"]');
  const winBtns = [...document.querySelectorAll('.window-control-btn, .window-control-close')].map((el) => rect(el));
  const titlebarStyle = titlebar ? getComputedStyle(titlebar) : null;
  const sidebarStyle = sidebar ? getComputedStyle(sidebar) : null;
  const shellStyle = shell ? getComputedStyle(shell) : null;
  const bodyStyle = getComputedStyle(document.body);
  const surfaceStyle = surface ? getComputedStyle(surface) : null;
  const brandStyle = brandText ? getComputedStyle(brandText) : null;

  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    hasReplacementCharacter: (document.body.innerText || '').includes('\uFFFD'),
    shellRect: rect(shell),
    titlebarRect: rect(titlebar),
    sidebarRect: rect(sidebar),
    surfaceRect: rect(surface),
    brandRect: rect(brandText),
    collapseBtnRect: rect(collapseBtn),
    settingsBtnRect: rect(settingsBtn),
    colorModeBtnRect: rect(colorModeBtn),
    winBtns,
    colors: {
      bodyBg: bodyStyle.backgroundColor,
      shellBg: shellStyle?.backgroundColor ?? null,
      titlebarBg: titlebarStyle?.backgroundColor ?? null,
      sidebarBg: sidebarStyle?.backgroundColor ?? null,
    },
    sidebarBorderRight: sidebarStyle?.borderRightWidth ?? null,
    surfaceBorderRadius: surfaceStyle?.borderRadius ?? null,
    surfaceBorderWidth: surfaceStyle?.borderTopWidth ?? null,
    brandOpacity: brandStyle?.opacity ?? null,
    brandFontSize: brandStyle?.fontSize ?? null,
    brandFontWeight: brandStyle?.fontWeight ?? null,
  };
});

const assertLShellGeometry = (label, data, expectedSidebarWidth = 232) => {
  check(`${label}: 顶栏高度 38px 且无水平溢出`, data.titlebarRect?.height === 38
    && data.titlebarRect?.top === 0
    && data.titlebarRect?.left === 0
    && Math.abs((data.titlebarRect?.width ?? 0) - data.innerWidth) <= 1
    && data.scrollWidth <= data.innerWidth + 1
    && !data.hasReplacementCharacter, data);

  check(`${label}: L 型外壳四处底色完全一致且侧栏无右边框`, data.colors.titlebarBg === data.colors.sidebarBg
    && data.colors.sidebarBg === data.colors.shellBg
    && data.colors.shellBg === data.colors.bodyBg
    && data.sidebarBorderRight === '0px', data.colors);

  check(`${label}: 左栏 top=38 宽度=${expectedSidebarWidth}，品牌文字常显`, data.sidebarRect?.top === 38
    && Math.abs((data.sidebarRect?.width ?? 0) - expectedSidebarWidth) <= 1
    && (data.brandRect?.width ?? 0) > 40
    && data.brandOpacity === '1', {
    sidebarRect: data.sidebarRect,
    brandRect: data.brandRect,
    brandOpacity: data.brandOpacity,
  });

  check(`${label}: 折叠按钮 26×26 圆角6 & 窗口按钮 34×26 & 侧栏底栏按钮不裁切`, data.collapseBtnRect?.width === 26
    && data.collapseBtnRect?.height === 26
    && data.winBtns.length === 3
    && data.winBtns.every((b) => b && b.width === 34 && b.height === 26)
    && (!data.colorModeBtnRect || data.colorModeBtnRect.right <= (data.sidebarRect?.right ?? 0) - 4)
    && (expectedSidebarWidth <= 80 || (data.settingsBtnRect && data.settingsBtnRect.right <= (data.sidebarRect?.right ?? 0) - 4)), {
    collapseBtnRect: data.collapseBtnRect,
    settingsBtnRect: data.settingsBtnRect,
    colorModeBtnRect: data.colorModeBtnRect,
    sidebarRight: data.sidebarRect?.right ?? null,
    winBtns: data.winBtns,
  });

  const surfaceBorderWidth = Number.parseFloat(data.surfaceBorderWidth ?? '0');
  check(`${label}: 主画布 top=38, right/bottom 留白 8px, 四角圆角 12px`, data.surfaceRect?.top === 38
    && Math.abs(data.innerWidth - (data.surfaceRect?.right ?? 0) - 8) <= 1
    && Math.abs(data.innerHeight - (data.surfaceRect?.bottom ?? 0) - 8) <= 1
    && Math.abs((data.surfaceRect?.left ?? 0) - expectedSidebarWidth) <= 1
    && data.surfaceBorderRadius === '12px'
    && surfaceBorderWidth >= 0.7
    && surfaceBorderWidth <= 1.2, {
    innerWidth: data.innerWidth,
    innerHeight: data.innerHeight,
    surfaceRect: data.surfaceRect,
    surfaceBorderRadius: data.surfaceBorderRadius,
    surfaceBorderWidth: data.surfaceBorderWidth,
  });
};

const checkSymmetricTopbar = async (page, label, selector) => {
  const padding = await page.locator(selector).first().evaluate((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      paddingLeft: Number.parseFloat(cs.paddingLeft),
      paddingRight: Number.parseFloat(cs.paddingRight),
      width: Math.round(r.width),
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    };
  });
  check(`${label}: 顶栏左右内边距对称（无 134px 冗余留白）`, padding.paddingLeft === padding.paddingRight
    && padding.paddingRight <= 24
    && padding.scrollWidth <= padding.clientWidth + 1, padding);
};

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
await mkdir(journalRoot, { recursive: true });

let app;
try {
  app = await electron.launch({
    args: [path.resolve('.')],
    env: {
      ...process.env,
      LM_USER_DATA_DIR: userDataDir,
      LM_JOURNAL_ROOT: journalRoot,
      NODE_ENV: 'production',
    },
    timeout: 60_000,
  });

  let page = await app.firstWindow();
  await page.addInitScript(() => {
    sessionStorage.setItem('splashShown', 'true');
  });
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    if (errorText.includes('ERR_ABORTED') || errorText.includes('NS_BINDING_ABORTED')) return;
    report.failedRequests.push(`${request.method()} ${request.url()}: ${errorText}`);
  });

  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  await seedData(page);

  const ensureExpandedSidebar = async (targetPage) => {
    const isCollapsedInitial = await targetPage.evaluate(() => (
      document.querySelector('[data-testid="lm-app-shell"]')?.classList.contains('lm-app-shell--sidebar-collapsed') ?? false
    ));
    if (isCollapsedInitial) {
      await targetPage.getByTestId('sidebar-collapse-toggle').click();
      await targetPage.waitForTimeout(350);
    }
  };

  await ensureExpandedSidebar(page);

  // Verify default zoom factor is 110% (1.1), test setting 120% + persistence across restart, then Ctrl+0 reset to 110%
  const initialZoomFactor = await page.evaluate(() => window.electronAPI.getZoomFactor?.() ?? null);
  const initialWebFrameZoom = await page.evaluate(() => Math.round((window.outerWidth / window.innerWidth) * 100) / 100);
  check('默认缩放启动即 110% (1.1)', initialZoomFactor === 1.1, {
    initialZoomFactor,
    initialWebFrameZoom,
  });

  await page.locator('.lm-sidebar-settings-button').click();
  await page.getByRole('tab', { name: /显示设置/ }).click();
  const zoom120Btn = page.locator('[data-zoom-option="1.2"]');
  await zoom120Btn.waitFor({ state: 'visible', timeout: 15_000 });
  await zoom120Btn.click();
  await page.waitForTimeout(300);
  const zoom120Pressed = await zoom120Btn.getAttribute('aria-pressed');
  check('外观设置切换 120% 立即生效', zoom120Pressed === 'true'
    && (await page.evaluate(() => window.electronAPI.getZoomFactor?.())) === 1.2, { zoom120Pressed });
  await capture(page, 'settings-zoom-120-light.png');

  await app.close();
  app = await electron.launch({
    args: [path.resolve('.')],
    env: {
      ...process.env,
      LM_USER_DATA_DIR: userDataDir,
      LM_JOURNAL_ROOT: journalRoot,
      NODE_ENV: 'production',
    },
    timeout: 60_000,
  });
  const relaunchedPage = await app.firstWindow();
  await relaunchedPage.addInitScript(() => {
    sessionStorage.setItem('splashShown', 'true');
  });
  relaunchedPage.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  relaunchedPage.on('pageerror', (error) => report.pageErrors.push(String(error)));
  relaunchedPage.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    if (errorText.includes('ERR_ABORTED') || errorText.includes('NS_BINDING_ABORTED')) return;
    report.failedRequests.push(`${request.method()} ${request.url()}: ${errorText}`);
  });
  await relaunchedPage.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  const persistedZoomFactor = await relaunchedPage.evaluate(() => window.electronAPI.getZoomFactor?.() ?? null);
  check('重启软件后仍保持已选 120% 缩放比例', persistedZoomFactor === 1.2, { persistedZoomFactor });

  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.webContents.sendInputEvent({ type: 'keyDown', keyCode: '0', modifiers: ['control'] });
    w.webContents.sendInputEvent({ type: 'keyUp', keyCode: '0', modifiers: ['control'] });
  });
  await relaunchedPage.waitForTimeout(300);
  const resetZoomFactor = await relaunchedPage.evaluate(() => window.electronAPI.getZoomFactor?.() ?? null);
  check('Ctrl+0 恢复默认 110% (1.1) 并持久化', resetZoomFactor === 1.1, { resetZoomFactor });

  // Continue full visual QA using relaunched page at 110% default zoom
  page = relaunchedPage;
  await ensureExpandedSidebar(page);

  for (const viewport of [{ width: 1440, height: 900 }, { width: 1180, height: 860 }]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(300);

    for (const mode of ['light', 'dark']) {
      await setColorMode(page, mode, 'emerald');
      const expanded = await inspectShell(page);
      assertLShellGeometry(`DailySummary ${mode} ${viewport.width}x${viewport.height} (展开)`, expanded, 232);
      await capture(page, `daily-summary-${mode}-expanded-${viewport.width}x${viewport.height}.png`);

      // Collapse sidebar and verify brand stays visible
      await page.getByTestId('sidebar-collapse-toggle').click();
      await page.waitForTimeout(400);
      const collapsed = await inspectShell(page);
      assertLShellGeometry(`DailySummary ${mode} ${viewport.width}x${viewport.height} (收起)`, collapsed, 74);
      await capture(page, `daily-summary-${mode}-collapsed-${viewport.width}x${viewport.height}.png`);

      // Expand back
      await page.getByTestId('sidebar-collapse-toggle').click();
      await page.waitForTimeout(400);
    }
  }

  // Verify all 6 themes at 1440x900 light + dark
  await page.setViewportSize({ width: 1440, height: 900 });
  const themes = ['mist', 'sunrise', 'sky', 'emerald', 'sunset', 'soil'];
  for (const mode of ['light', 'dark']) {
    for (const theme of themes) {
      await setColorMode(page, mode, theme);
      const info = await inspectShell(page);
      check(`主题 ${mode}/${theme}: L 型外壳颜色与画布一致`, info.colors.titlebarBg === info.colors.sidebarBg
        && info.colors.titlebarBg === info.colors.bodyBg, info.colors);
      if (theme === 'soil' || theme === 'sunrise' || theme === 'sky') {
        await capture(page, `theme-${mode}-${theme}-1440x900.png`);
      }
    }
  }

  // Verify symmetric topbars across Calendar, Notes (with outline), TaskManager, AIAssistant at 1440x900 light & dark
  for (const mode of ['light', 'dark']) {
    await setColorMode(page, mode, 'emerald');

    // Calendar
    await page.getByTestId('sidebar-nav-7').click();
    await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(300);
    await checkSymmetricTopbar(page, `Calendar ${mode}`, '#page-calendar .cal-topbar');
    await capture(page, `calendar-${mode}-1440x900.png`);

    // Notes + Outline + JournalLibrary parity & prototype alignment
    await page.getByTestId('sidebar-nav-9').click();
    await page.getByTestId('notes-figma-scene').waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(400);
    const noteRow = page.locator('.notes-doc-row').filter({ hasText: 'L型外壳验收笔记' }).first();
    if (await noteRow.count()) {
      await noteRow.click();
      await page.waitForTimeout(500);
    }
    if (!(await page.getByTestId('notes-outline-rail').count())) {
      await page.getByRole('button', { name: '更多排版与文档设置' }).click();
      const outlineItem = page.getByText('显示目录大纲');
      await outlineItem.waitFor({ state: 'visible', timeout: 10_000 });
      await outlineItem.click();
      await page.waitForTimeout(300);
    }

    // Resize sidebar by 20px via keyboard separator in light mode to test cross-mode shared width persistence
    if (mode === 'light') {
      const sep = page.locator('#page-notes [role="separator"][aria-label="调整侧栏宽度"]');
      await sep.focus();
      await sep.press('ArrowRight');
      await page.waitForTimeout(150);
    }

    await checkSymmetricTopbar(page, `Notes ${mode}`, '#page-notes .notes-stage-head');
    const notesMetrics = await page.evaluate(() => {
      const rail = document.querySelector('#page-notes .notes-left-rail');
      const outline = document.querySelector('#page-notes .notes-right-rail');
      const stageHead = document.querySelector('#page-notes .notes-stage-head');
      const toolbar = document.querySelector('#page-notes .notes-mdxeditor .mdxeditor-toolbar, #page-notes .notes-mdxeditor [class*="toolbarRoot"]');
      const activePara = document.querySelector('#page-notes .notes-toolbar-blocktype-button[data-state="on"]');
      const docItem = document.querySelector('#page-notes .notes-doc-item');
      const navActive = document.querySelector('.lm-app-shell .sidebar-item.active');
      const floatBtn = document.querySelector('[data-testid="global-ai-float-button"]');
      const arrowInSelectTrigger = document.querySelector('#page-notes .notes-mdxeditor [class*="toolbarButtonSelectTrigger"] [class*="selectDropdownArrow"]');
      return {
        railWidth: rail ? Math.round(rail.getBoundingClientRect().width) : null,
        outlinePadTop: outline ? Number.parseFloat(getComputedStyle(outline).paddingTop) : null,
        stageHeadBorderBottom: stageHead ? getComputedStyle(stageHead).borderBottomWidth : null,
        toolbarHeight: toolbar ? Math.round(toolbar.getBoundingClientRect().height) : null,
        toolbarScrollWidth: toolbar ? toolbar.scrollWidth : null,
        toolbarClientWidth: toolbar ? toolbar.clientWidth : null,
        activeParaBg: activePara ? getComputedStyle(activePara).backgroundColor : null,
        activeParaRadius: activePara ? getComputedStyle(activePara).borderRadius : null,
        docItemFontFamily: docItem ? getComputedStyle(docItem).fontFamily : null,
        navActiveShadow: navActive ? getComputedStyle(navActive).boxShadow : null,
        floatBtnPresent: Boolean(floatBtn),
        arrowDisplay: arrowInSelectTrigger ? getComputedStyle(arrowInSelectTrigger).display : 'none',
      };
    });
    check(`Notes ${mode}: 右栏大纲顶部内边距=14px`, notesMetrics.outlinePadTop === 14, notesMetrics);
    check(`Notes ${mode}: 工具栏单行扁平无横向溢出且无双分割线/蓝球/悬浮遮挡`, notesMetrics.stageHeadBorderBottom === '0px'
      && (notesMetrics.toolbarHeight ?? 99) <= 44
      && (notesMetrics.toolbarScrollWidth ?? 999) <= (notesMetrics.toolbarClientWidth ?? 0) + 1
      && notesMetrics.activeParaRadius === '6px'
      && notesMetrics.arrowDisplay === 'none'
      && !notesMetrics.docItemFontFamily?.toLowerCase().includes('arial')
      && notesMetrics.navActiveShadow === 'none'
      && !notesMetrics.floatBtnPresent, notesMetrics);
    await capture(page, `notes-${mode}-1440x900.png`);

    // Switch to JournalLibrary and verify shared sidebar width, 28px search button, removed notice, no float button
    await page.locator('#page-notes button[data-notes-lib="journals"]').click();
    await page.getByTestId('journal-library-workbench').waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(450);
    const journalMetrics = await page.evaluate(() => {
      const rail = document.querySelector('#page-notes .notes-left-rail');
      const searchBtn = document.querySelector('#page-notes .notes-journal-rail-bar .notes-icon-bar__btn');
      const noticeCount = document.querySelectorAll('#page-notes .notes-journal-notice').length;
      const floatBtn = document.querySelector('[data-testid="global-ai-float-button"]');
      return {
        railWidth: rail ? Math.round(rail.getBoundingClientRect().width) : null,
        searchBtnWidth: searchBtn ? Math.round(searchBtn.getBoundingClientRect().width) : null,
        noticeCount,
        floatBtnPresent: Boolean(floatBtn),
      };
    });
    check(`JournalLibrary ${mode}: 左栏与 Notes 完全同宽、搜索按钮 28px、无说明块、无悬浮球`, journalMetrics.railWidth === notesMetrics.railWidth
      && journalMetrics.searchBtnWidth === 28
      && journalMetrics.noticeCount === 0
      && !journalMetrics.floatBtnPresent, journalMetrics);
    await capture(page, `journal-${mode}-1440x900.png`);

    // Switch back to Notes and verify previously opened note is auto-restored (not empty stage)
    await page.locator('#page-notes button[data-notes-lib="notes"]').click();
    await page.getByTestId('notes-figma-scene').waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(450);
    const restoredEmptyCount = await page.locator('#page-notes .notes-empty-stage').count();
    const restoredTitleVal = await page.locator('#page-notes .notes-head-title-input').inputValue().catch(() => '');
    check(`Notes ${mode}: 从日记库切回自动恢复刚才打开的笔记`, restoredEmptyCount === 0
      && restoredTitleVal.includes('L型外壳验收笔记'), { restoredEmptyCount, restoredTitleVal });

    // TaskManager
    await page.getByTestId('sidebar-nav-2').click();
    await page.getByTestId('task-manager-top-band').waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(300);
    await checkSymmetricTopbar(page, `TaskManager ${mode}`, '.task-manager-figma-scene__top-band');
    await capture(page, `task-manager-${mode}-1440x900.png`);

    // AIAssistant
    await page.getByTestId('sidebar-nav-11').click();
    await page.getByTestId('ai-chat-topbar').waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(300);
    await checkSymmetricTopbar(page, `AIAssistant ${mode}`, '.aiwb-header');
    const aiMetrics = await page.evaluate(() => {
      const center = document.querySelector('.aiwb-startup-center');
      const cards = document.querySelector('.aiwb-startup__cards');
      return {
        centerScrollWidth: center ? center.scrollWidth : null,
        centerClientWidth: center ? center.clientWidth : null,
        cardsRight: cards ? Math.round(cards.getBoundingClientRect().right) : null,
        centerRight: center ? Math.round(center.getBoundingClientRect().right) : null,
      };
    });
    check(`AIAssistant ${mode}: 110% 默认缩放下中栏无横向溢出`, (aiMetrics.centerScrollWidth ?? 999) <= (aiMetrics.centerClientWidth ?? 0) + 1
      && (aiMetrics.cardsRight ?? 0) <= (aiMetrics.centerRight ?? 9999) + 1, aiMetrics);
    await capture(page, `ai-assistant-${mode}-1440x900.png`);
  }

  // Verify FocusTimer fullscreen enter & exit seamless transition
  await setColorMode(page, 'light', 'emerald');
  await page.getByTestId('sidebar-nav-3').click();
  await page.getByTestId('focus-paper-scene').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: '进入全屏' }).click();
  await page.getByTestId('focus-fullscreen-scene').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(500);
  const fullscreenCheck = await page.evaluate(() => {
    const chrome = document.querySelector('[data-testid="lm-app-chrome"]');
    const surface = document.querySelector('[data-testid="lm-content-surface"]');
    const r = surface ? surface.getBoundingClientRect() : null;
    const cs = surface ? getComputedStyle(surface) : null;
    return {
      chromePresent: Boolean(chrome),
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      rect: r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null,
      borderRadius: cs?.borderRadius ?? null,
      borderWidth: cs?.borderTopWidth ?? null,
      boxShadow: cs?.boxShadow ?? null,
    };
  });
  check('FocusTimer 全屏沉浸模式: chrome 隐藏、主画布 100vw×100vh 零边缘零圆角', !fullscreenCheck.chromePresent
    && fullscreenCheck.rect?.left === 0
    && fullscreenCheck.rect?.top === 0
    && Math.abs((fullscreenCheck.rect?.width ?? 0) - fullscreenCheck.innerWidth) <= 1
    && Math.abs((fullscreenCheck.rect?.height ?? 0) - fullscreenCheck.innerHeight) <= 1
    && fullscreenCheck.borderRadius === '0px'
    && fullscreenCheck.borderWidth === '0px'
    && fullscreenCheck.boxShadow === 'none', fullscreenCheck);
  await capture(page, 'focus-fullscreen.png');

  await page.getByRole('button', { name: '退出全屏' }).click();
  await page.getByTestId('lm-app-chrome').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(500);
  const restored = await inspectShell(page);
  assertLShellGeometry('FocusTimer 退出全屏后恢复 L 型外壳', restored, 232);
  await capture(page, 'focus-restored-1440x900.png');

  check('Electron: 无控制台错误', report.consoleErrors.length === 0, report.consoleErrors);
  check('Electron: 无页面错误', report.pageErrors.length === 0, report.pageErrors);
  check('Electron: 无失败请求', report.failedRequests.length === 0, report.failedRequests);
} catch (error) {
  report.error = String(error?.stack ?? error);
  check('Electron: 执行完成', false, report.error);
} finally {
  await app?.close().catch(() => undefined);
  report.finishedAt = new Date().toISOString();
  report.failedCheckCount = report.checks.filter((entry) => !entry.passed).length;
  report.checkCount = report.checks.length;
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    reportPath,
    checkCount: report.checkCount,
    failedCheckCount: report.failedCheckCount,
    consoleErrors: report.consoleErrors,
    pageErrors: report.pageErrors,
    failedRequests: report.failedRequests,
  }, null, 2));
}

if (report.failedCheckCount > 0) process.exitCode = 1;
