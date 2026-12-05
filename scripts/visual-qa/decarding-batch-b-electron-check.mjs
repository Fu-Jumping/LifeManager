import { _electron as electron } from 'playwright';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/decarding-batch-b');
const userDataDir = path.join(outDir, 'userdata');
const journalRoot = path.join(outDir, 'journals');
const reportPath = path.join(outDir, 'electron-check.json');

const report = {
  startedAt: new Date().toISOString(),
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
  console.log(`[batch-b-qa] ${passed ? 'PASS' : 'FAIL'} ${name}`);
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
};

const seedData = async (page) => {
  await page.evaluate(async () => {
    const root = await window.notesAPI.getRoot();
    if (root) {
      const separator = root.includes('\\') ? '\\' : '/';
      const notePath = `${root}${separator}验收笔记.md`;
      await window.notesAPI.create(notePath, 'file');
      await window.notesAPI.writeFile(notePath, [
        '# 验收笔记',
        '',
        '## 今日记录',
        '',
        '这是一篇用于验收大纲、深色代码块和引用块的笔记。',
        '',
        '> 引用块需要在深色模式下保持清晰。',
        '',
        '```ts',
        'const message = "深色代码块";',
        'console.log(message);',
        '```',
        '',
        '### 后续安排',
        '',
        '- 检查编辑器',
        '- 检查大纲',
      ].join('\n'));
    }

    const db = await window.electronAPI.dbRead();
    const date = '2026-12-04';
    await window.electronAPI.dbUpdate('journals', {
      ...db.journals,
      [date]: {
        date,
        lifeLog: [
          '# 2026-12-04',
          '',
          '## 今日记录',
          '',
          '日记库验收正文。',
          '',
          '### 明日计划',
          '',
          '- 继续验收',
        ].join('\n'),
        showInLibrary: true,
        createdAt: '2026-12-04T08:00:00.000Z',
        updatedAt: '2026-12-04T08:00:00.000Z',
      },
    });

    await window.electronAPI.dbUpdate('semesters', [{
      id: 'semester-qa',
      name: '2026-2027 第一学期',
      startDate: '2026-09-01',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-08-20T08:00:00.000Z',
      updatedAt: '2026-08-20T08:00:00.000Z',
    }]);

    await window.electronAPI.dbUpdate('courses', [{
      id: 'course-qa',
      name: '验收课程',
      semesterId: 'semester-qa',
      color: '#5B8DEF',
      teacher: '验收老师',
      defaultLocation: 'A101',
      schedule: [{
        dayOfWeek: 1,
        startTime: '08:00',
        endTime: '10:00',
        weekType: 'all',
        startWeek: 1,
        endWeek: 20,
        location: 'A101',
      }],
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    }]);

    await window.electronAPI.dbUpdate('tasks', [
      {
        id: 'task-qa',
        title: '验收任务',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-12-01',
        planDate: '2026-12-01',
        startTime: '14:00',
        endTime: '15:00',
        color: '#E5A24A',
        scene: 'study',
        createdAt: '2026-11-28T08:00:00.000Z',
        updatedAt: '2026-11-28T08:00:00.000Z',
      },
      {
        id: 'task-qa-allday',
        title: '验收全天事项',
        status: 'todo',
        dateMode: 'single',
        startDate: '2026-12-02',
        planDate: '2026-12-02',
        color: '#6F973F',
        scene: 'life',
        createdAt: '2026-11-28T08:00:00.000Z',
        updatedAt: '2026-11-28T08:00:00.000Z',
      },
    ]);
  });
};

const inspectCalendar = (page) => page.evaluate(() => {
  const scene = document.querySelector('[data-testid="calendar-paper-scene"]');
  const toolbar = document.querySelector('[data-testid="calendar-paper-toolbar"]');
  const actions = document.querySelector('.cal-topbar__actions');
  const workbench = document.querySelector('[data-testid="calendar-paper-workbench"]');
  const rail = document.querySelector('#cal-left-rail');
  const weekBoard = document.querySelector('[data-testid="calendar-paper-week-board"]');
  const inspector = document.querySelector('#cal-inspector');
  const courseBlock = document.querySelector('.cal-event-block.is-course');
  const taskBlock = document.querySelector('.cal-event-block.is-event');
  const currentTime = document.querySelector('[data-testid="calendar-paper-current-time"]');
  const describeText = (element) => {
    if (!element) return null;
    const css = getComputedStyle(element);
    return { color: css.color, background: css.backgroundColor, borderColor: css.borderColor };
  };
  const rect = (element) => {
    if (!element) return null;
    const box = element.getBoundingClientRect();
    return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
  };
  return {
    scene: rect(scene),
    toolbar: rect(toolbar),
    actions: rect(actions),
    workbench: rect(workbench),
    rail: rect(rail),
    railDisplay: rail ? getComputedStyle(rail).display : null,
    weekBoard: rect(weekBoard),
    inspector: rect(inspector),
    inspectorOpen: inspector?.classList.contains('is-open') ?? false,
    winControls: rect(document.querySelector('.window-controls')),
    sceneScrollWidth: scene?.scrollWidth ?? 0,
    sceneClientWidth: scene?.clientWidth ?? 0,
    sceneScrollHeight: scene?.scrollHeight ?? 0,
    sceneClientHeight: scene?.clientHeight ?? 0,
    pageScrollWidth: document.documentElement.scrollWidth,
    pageClientWidth: document.documentElement.clientWidth,
    hasReplacementCharacter: (document.body.innerText || '').includes('\uFFFD'),
    hasHeroGlyph: Boolean(document.querySelector('.cal-hero-glyph')),
    dayHeaderCount: document.querySelectorAll('[data-testid="calendar-paper-weekday-header"]').length,
    hourLabelCount: document.querySelectorAll('.cal-hour-label').length,
    courseBlock: describeText(courseBlock),
    taskBlock: describeText(taskBlock),
    currentTimeColor: currentTime ? getComputedStyle(currentTime).backgroundColor : null,
    hasCourseBlock: Boolean(courseBlock),
    hasTaskBlock: Boolean(taskBlock),
    hasAllDayStrip: Boolean(document.querySelector('.cal-allday-strip')),
    hasTimeBody: Boolean(document.querySelector('.cal-time-body')),
  };
});

const inspectNotes = (page, sceneTestId) => page.evaluate((testId) => {
  const scene = document.querySelector(`[data-testid="${testId}"]`);
  const shell = document.querySelector('.notes-shell');
  const outline = document.querySelector('.notes-right-rail');
  const outlineHead = document.querySelector('.notes-outline-head');
  const leftRail = document.querySelector('#notes-left-rail');
  const centerStage = document.querySelector('#notes-center-stage');
  const stageHead = document.querySelector('.notes-stage-head');
  const editor = document.querySelector('.notes-mdxeditor');
  const rect = (element) => {
    if (!element) return null;
    const box = element.getBoundingClientRect();
    return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
  };
  return {
    scene: rect(scene),
    shell: rect(shell),
    outline: rect(outline),
    outlineHead: rect(outlineHead),
    outlinePaddingTop: outline ? Number.parseFloat(getComputedStyle(outline).paddingTop) : 0,
    outlineOpen: Boolean(outline),
    leftRail: rect(leftRail),
    centerStage: rect(centerStage),
    stageHead: rect(stageHead),
    editor: rect(editor),
    winControls: rect(document.querySelector('.window-controls')),
    sceneScrollWidth: scene?.scrollWidth ?? 0,
    sceneClientWidth: scene?.clientWidth ?? 0,
    sceneScrollHeight: scene?.scrollHeight ?? 0,
    sceneClientHeight: scene?.clientHeight ?? 0,
    pageScrollWidth: document.documentElement.scrollWidth,
    pageClientWidth: document.documentElement.clientWidth,
    hasReplacementCharacter: (document.body.innerText || '').includes('\uFFFD'),
    headingCount: document.querySelectorAll('[data-testid="notes-outline-link"]').length,
    hasLibTabs: Boolean(document.querySelector('.notes-lib-tabs')),
    hasIconBar: Boolean(document.querySelector('.notes-icon-bar')),
    hasImportBar: Boolean(document.querySelector('.notes-import-bar')),
    hasJournalRailBar: Boolean(document.querySelector('.notes-journal-rail-bar')),
  };
}, sceneTestId);

const assertNoPageOverflow = (label, layout) => {
  check(`${label}: 无意外横向溢出`, layout.pageScrollWidth <= layout.pageClientWidth + 1
    && layout.sceneScrollWidth <= layout.sceneClientWidth + 1, layout);
  check(`${label}: 页面根无意外纵向溢出`, layout.sceneScrollHeight <= layout.sceneClientHeight + 1, layout);
  check(`${label}: 中文渲染无乱码`, !layout.hasReplacementCharacter, layout);
};

const parseRgb = (value) => {
  const text = String(value ?? '');
  const rgbMatch = text.match(/rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  const srgbMatch = text.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
  if (srgbMatch) {
    return [Number(srgbMatch[1]) * 255, Number(srgbMatch[2]) * 255, Number(srgbMatch[3]) * 255];
  }
  return null;
};

const relativeLuminance = (rgb) => {
  if (!rgb) return null;
  const [r, g, b] = rgb.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
};

const contrastRatio = (foreground, background) => {
  const front = relativeLuminance(parseRgb(foreground));
  const back = relativeLuminance(parseRgb(background));
  if (front === null || back === null) return 0;
  return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
};

const openCalendar = async (page) => {
  await page.getByTestId('sidebar-nav-7').click();
  await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(400);
};

const ensureCalendarPanels = async (page) => {
  const leftRail = page.locator('#cal-left-rail');
  if (await leftRail.count() && (await leftRail.getAttribute('hidden')) !== null) {
    await page.getByRole('button', { name: '切换侧边日期与待排栏' }).click();
  }
  const inspector = page.locator('#cal-inspector');
  if (await inspector.count() && !(await inspector.evaluate((node) => node.classList.contains('is-open')))) {
    await page.getByRole('button', { name: '本周概览' }).click();
  }
  await page.waitForTimeout(250);
};

const ensureOutline = async (page) => {
  if (await page.getByTestId('notes-outline-rail').count()) return;
  await page.getByRole('button', { name: '更多排版与文档设置' }).click();
  const item = page.getByText('显示目录大纲');
  await item.waitFor({ state: 'visible', timeout: 10_000 });
  await item.click();
  await page.waitForTimeout(250);
};

const setJournalMood = async (page, mood) => {
  await page.getByRole('button', { name: '切换当日心情' }).click();
  const menu = page.locator('.ant-dropdown:visible');
  await menu.getByText(mood, { exact: true }).click();
  await page.waitForTimeout(400);
};

const addNoteTag = async (page, tag) => {
  let input = page.getByRole('textbox', { name: '添加标签' });
  if (!(await input.count())) {
    await page.getByRole('button', { name: '更多排版与文档设置' }).click();
    await page.getByText(/显示标签/).click();
    input = page.getByRole('textbox', { name: '添加标签' });
  }
  await input.fill(tag);
  await input.press('Enter');
  await page.waitForTimeout(400);
};

const openNotes = async (page) => {
  await page.getByTestId('sidebar-nav-9').click();
  await page.waitForTimeout(500);

  const notesTab = page.getByRole('button', { name: '笔记文档' });
  if (await notesTab.count()) {
    const pressed = await notesTab.getAttribute('aria-pressed');
    if (pressed !== 'true') {
      await notesTab.click();
      await page.waitForTimeout(500);
    }
  }

  await page.getByTestId('notes-figma-scene').waitFor({ state: 'visible', timeout: 60_000 });
  const noteNode = page.locator('.notes-doc-row').filter({ hasText: '验收笔记' }).first();
  if (await noteNode.count()) {
    await noteNode.click();
  }
  await page.waitForSelector('.notes-mdxeditor', { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
};

const openJournal = async (page) => {
  const journalTab = page.getByRole('button', { name: '日记库' });
  if (await journalTab.count()) {
    const pressed = await journalTab.getAttribute('aria-pressed');
    if (pressed !== 'true') {
      await journalTab.click();
    }
  }
  await page.getByTestId('journal-library-workbench').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(600);

  if (!(await page.getByRole('textbox', { name: '搜索标题或正文' }).count())) {
    await page.getByRole('button', { name: '展开或收起搜索框' }).click();
  }
  const searchInput = page.getByRole('textbox', { name: '搜索标题或正文' });
  if (await searchInput.count()) {
    await searchInput.fill('2026-12-04');
    await page.waitForTimeout(800);
    const result = page.locator('.notes-doc-row').filter({ hasText: '2026-12-04' }).first();
    if (await result.count()) {
      await result.click();
    }
    await page.waitForTimeout(800);
    await searchInput.fill('');
  }

  await page.waitForSelector('.notes-mdxeditor', { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
};

const runViewport = async (page, mode, viewport) => {
  await page.setViewportSize(viewport);
  await page.waitForTimeout(300);

  await openCalendar(page);
  await ensureCalendarPanels(page);
  const calendar = await inspectCalendar(page);
  await assertNoPageOverflow(`Calendar ${mode} ${viewport.width}x${viewport.height}`, calendar);
  check(`Calendar ${mode} ${viewport.width}x${viewport.height}: 顶栏操作不被窗口按钮遮挡`, Boolean(calendar.actions
    && calendar.winControls
    && calendar.actions.right <= calendar.winControls.left - 2), calendar);
  check(`Calendar ${mode} ${viewport.width}x${viewport.height}: 原型周历结构完整`, Boolean(calendar.scene)
    && calendar.dayHeaderCount === 7
    && calendar.hourLabelCount >= 15
    && calendar.hasAllDayStrip
    && calendar.hasTimeBody
    && calendar.hasHeroGlyph
    && calendar.weekBoard?.width > 0
    && calendar.rail?.width > 0
    && calendar.inspectorOpen, calendar);
  const courseContrast = contrastRatio(calendar.courseBlock?.color, calendar.courseBlock?.background);
  const taskContrast = contrastRatio(calendar.taskBlock?.color, calendar.taskBlock?.background);
  check(`Calendar ${mode} ${viewport.width}x${viewport.height}: 课程与任务块文字对比度达标`, calendar.hasCourseBlock
    && calendar.hasTaskBlock
    && courseContrast >= 4.5
    && taskContrast >= 4.5, { courseContrast, taskContrast, course: calendar.courseBlock, task: calendar.taskBlock });
  await capture(page, `calendar-${mode}-${viewport.width}x${viewport.height}.png`);

  await page.getByRole('button', { name: '切换侧边日期与待排栏' }).click();
  const collapsed = await inspectCalendar(page);
  check(`Calendar ${mode} ${viewport.width}x${viewport.height}: 左栏收起无白边`, collapsed.railDisplay === 'none'
    && collapsed.weekBoard.left <= collapsed.workbench.left + 1, collapsed);

  await openNotes(page);
  await ensureOutline(page);
  if (viewport.width === 1440) {
    await addNoteTag(page, '验收标签');
    const noteMeta = await page.evaluate(async () => window.notesAPI.readMeta());
    check(`Notes ${mode}: 标签写入侧车文件`, Boolean(noteMeta?.success
      && Object.values(noteMeta.meta?.docs ?? {}).some((entry) => entry.tags.includes('验收标签'))), noteMeta);
  }
  const notes = await inspectNotes(page, 'notes-figma-scene');
  await assertNoPageOverflow(`Notes ${mode} ${viewport.width}x${viewport.height}`, notes);
  check(`Notes ${mode} ${viewport.width}x${viewport.height}: 原型三栏与大纲安全带`, notes.outlineOpen
    && notes.hasLibTabs
    && notes.hasIconBar
    && notes.hasImportBar
    && Boolean(notes.leftRail)
    && Boolean(notes.centerStage)
    && Boolean(notes.stageHead)
    && Boolean(notes.editor)
    && notes.outlinePaddingTop >= 52
    && Boolean(notes.outlineHead)
    && notes.outlineHead.top >= (notes.winControls?.bottom ?? 0) - 1
    && notes.headingCount >= 1, notes);
  await capture(page, `notes-${mode}-${viewport.width}x${viewport.height}.png`);

  await openJournal(page);
  await ensureOutline(page);
  if (viewport.width === 1440) {
    await setJournalMood(page, '开心');
    const journalMeta = await page.evaluate(async () => window.journalLibraryAPI?.getMeta?.());
    check(`JournalLibrary ${mode}: 心情写入 journals 主数据`, Boolean(journalMeta?.success
      && journalMeta.meta?.['2026-12-04']?.mood === '开心'), journalMeta);
  }
  const journals = await inspectNotes(page, 'notes-figma-scene');
  await assertNoPageOverflow(`JournalLibrary ${mode} ${viewport.width}x${viewport.height}`, journals);
  check(`JournalLibrary ${mode} ${viewport.width}x${viewport.height}: 镜像侧栏、大纲与提示可用`, journals.outlineOpen
    && journals.hasLibTabs
    && journals.hasJournalRailBar
    && journals.outlinePaddingTop >= 52
    && journals.headingCount >= 1
    && (await page.getByText('当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。').count()) > 0, journals);
  await capture(page, `journals-${mode}-${viewport.width}x${viewport.height}.png`);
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

  const page = await app.firstWindow();
  await page.addInitScript(() => {
    sessionStorage.setItem('splashShown', 'true');
  });
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    if (errorText.includes('ERR_ABORTED') || errorText.includes('NS_BINDING_ABORTED')) {
      return;
    }
    report.failedRequests.push(`${request.method()} ${request.url()}: ${errorText}`);
  });

  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  await seedData(page);
  await setColorMode(page, 'light');

  for (const mode of ['light', 'dark']) {
    await setColorMode(page, mode);
    await runViewport(page, mode, { width: 1920, height: 1080 });
    await runViewport(page, mode, { width: 1440, height: 900 });
    await runViewport(page, mode, { width: 1180, height: 860 });
  }

  const themeAccents = {
    light: {
      emerald: '#2A8851',
      sunrise: '#D98B16',
      sunset: '#7950C9',
      mist: '#5E6C7D',
      sky: '#3E96E8',
      soil: '#8C5A3C',
    },
    dark: {
      emerald: '#2E8C54',
      sunrise: '#D98D1A',
      sunset: '#7E54CF',
      mist: '#879AB0',
      sky: '#74B9F7',
      soil: '#C48760',
    },
  };
  const expectedBackground = { light: '#FBF9F6', dark: '#161513' };
  for (const mode of ['light', 'dark']) {
    for (const theme of Object.keys(themeAccents[mode])) {
      await setColorMode(page, mode, theme);
      const evidence = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return {
          mode: document.documentElement.getAttribute('data-color-mode'),
          theme: document.documentElement.getAttribute('data-theme'),
          accent: style.getPropertyValue('--lm-paper-accent').trim().toUpperCase(),
          background: style.getPropertyValue('--lm-paper-bg').trim().toUpperCase(),
        };
      });
      check(`主题 ${mode}/${theme}: accent 与底色跟随`, evidence.mode === mode
        && evidence.theme === theme
        && evidence.accent === themeAccents[mode][theme].toUpperCase()
        && evidence.background === expectedBackground[mode].toUpperCase(), evidence);
    }
  }
  await setColorMode(page, 'light', 'emerald');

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
