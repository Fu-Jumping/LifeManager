// LifeManager 真实桌面窗口（UI E2E 第 5 批：UI-22 深色模式全套视觉与对比度 / UI-23 项目陪跑与日记库抽屉 / UI-24 本周复盘隐私确认弹窗 / UI-25 联网思考控制与整理沉淀 / UI-26 重启桌面恢复 / UI-27 HTTP 429 故障大白话报错与恢复）
// 运行前需先执行 `npx vite build`。全程使用 LM_USER_DATA_DIR 隔离目录，零接触用户真实数据。
import { createHash } from 'node:crypto';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronBinary from 'electron';
import { _electron as electron } from '@playwright/test';
import { applySeedToSqliteFile, EVAL_ANCHOR_DATE } from './agent-eval-seed.mjs';
import { resolveLiveEvalConfig } from './eval-env-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const outDir = path.join(repoRoot, 'artifacts/eval');
const screenshotsDir = path.join(outDir, 'ui-e2e-batch5');
mkdirSync(screenshotsDir, { recursive: true });

const hashFileIfExists = (filePath) => {
  if (!existsSync(filePath)) return null;
  return createHash('md5').update(readFileSync(filePath)).digest('hex');
};

const realAppDir = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'lifemanager')
  : null;
const realFilesToGuard = realAppDir
  ? ['lifemanager.db', 'db.json', 'config.json'].map((f) => path.join(realAppDir, f))
  : [];
const realHashesBefore = Object.fromEntries(
  realFilesToGuard.map((filePath) => [filePath, hashFileIfExists(filePath)]),
);

const resolvedConfig = resolveLiveEvalConfig({ repoRoot });
if (!resolvedConfig.hasApiKey) {
  console.error('[ui-e2e-b5] 未检测到测试 API 密钥（LM_EVAL_API_KEY / .env.eval.local）。');
  process.exit(1);
}

const tempUserDataDir = mkdtempSync(path.join(tmpdir(), 'lm-ui-e2e-b5-'));
const tempDbPath = path.join(tempUserDataDir, 'lifemanager.db');
const tempNotesDir = path.join(tempUserDataDir, 'Documents', 'LifeManager', 'Notes');

const seedSummary = await applySeedToSqliteFile(tempDbPath, tempNotesDir, {
  preserveSettings: false,
});

const consoleErrors = [];
const pageErrors = [];
const mainStderrLines = [];
const scenarios = [];

const TECH_LEAK_REGEX = /\b(?:records\.query|records\.search_fulltext|context\.get_daily_snapshot|task\.create|task\.softDelete|tasks\.batch_reschedule|water\.setAmount|diet\.create|sleep\.upsert|notes\.create_note|notes\.update_note|skills\.load|local_only|excluded_from_ai|user_locked|version_mismatch|awaiting_approval|undoToken|contentHash)\b|\bTier\s*[ABC0]\b/i;

const recordScenario = (id, title, passed, details, screenshot, extra = undefined) => {
  scenarios.push({ id, title, passed, details, screenshot, ...(extra ? { extra } : {}) });
  console.log(`[ui-e2e-b5] ${id} (${passed ? 'PASS' : 'FAIL'}): ${title} -> ${details}`);
};

const waitForAssistantTurnComplete = async (
  page,
  scopeRoot,
  targetAssistantCount,
  { prevPageErrorsLen, prevConsoleErrorsLen, timeoutMs = 95_000, allowErrorStatus = false } = {},
) => {
  const start = Date.now();
  let everStartedBusy = false;

  while (Date.now() - start < timeoutMs) {
    const snap = await scopeRoot.evaluate((el, expectedCount) => {
      const sendBtn = el.querySelector('button[aria-label="发送"]');
      const stopBtn = el.querySelector('[data-testid="ai-chat-stop"]');
      const msgs = el.querySelectorAll('.aiwb-msg--assistant');
      const lastMsg = msgs[msgs.length - 1];
      const meta = lastMsg?.querySelector('.aiwb-msg__meta[data-status]');
      const status = meta?.getAttribute('data-status') ?? '';
      const richNodes = lastMsg ? Array.from(lastMsg.querySelectorAll('.aiwb-msg__rich, .aiwb-msg__text, .aiwb-msg__error')) : [];
      const bodyText = richNodes.map((n) => n.textContent || '').join('\n').trim();
      return {
        hasSendBtn: Boolean(sendBtn),
        hasStopBtn: Boolean(stopBtn),
        assistantCount: msgs.length,
        lastStatus: status,
        enough: msgs.length >= expectedCount,
        bodyText,
      };
    }, targetAssistantCount);

    if (snap.hasStopBtn || snap.enough) {
      everStartedBusy = true;
    }

    if (snap.hasSendBtn && !snap.hasStopBtn && snap.enough && snap.lastStatus !== 'streaming') {
      await page.waitForTimeout(900);
      return snap;
    }

    const elapsed = Date.now() - start;
    const newPageErrs = pageErrors.slice(prevPageErrorsLen ?? 0);
    const newConsoleErrs = consoleErrors.slice(prevConsoleErrorsLen ?? 0);

    if (
      !allowErrorStatus
      && elapsed > 4_000
      && !everStartedBusy
      && snap.hasSendBtn
      && !snap.hasStopBtn
      && !snap.enough
    ) {
      throw new Error(
        `发送后 4 秒未进入生成态也无助手回复 (pageErrors=${JSON.stringify(newPageErrs)}, consoleErrors=${JSON.stringify(newConsoleErrs)})`,
      );
    }

    await page.waitForTimeout(750);
  }

  throw new Error(`等待助手回复超时 (${timeoutMs}ms)`);
};

const sendChatMessage = async (
  page,
  scopeRoot,
  text,
  { timeoutMs = 95_000, allowErrorStatus = false } = {},
) => {
  const beforeCount = await scopeRoot.locator('.aiwb-msg--assistant').count();
  const beforeUserCount = await scopeRoot.locator('.aiwb-msg--user').count();
  const prevPageErrorsLen = pageErrors.length;
  const prevConsoleErrorsLen = consoleErrors.length;

  const textbox = scopeRoot.getByRole('textbox', { name: 'AI 输入' });
  await textbox.click();
  await textbox.fill(text);
  await page.waitForTimeout(150);

  const sendBtn = scopeRoot.getByRole('button', { name: '发送' }).first();
  await sendBtn.click();

  await page.waitForTimeout(900);
  const afterClickState = await scopeRoot.evaluate((el) => ({
    textareaVal: el.querySelector('textarea[aria-label="AI 输入"]')?.value ?? '',
    userMsgCount: el.querySelectorAll('.aiwb-msg--user').length,
    hasStopBtn: Boolean(el.querySelector('[data-testid="ai-chat-stop"]')),
  }));

  if (
    afterClickState.userMsgCount === beforeUserCount
    && !afterClickState.hasStopBtn
    && afterClickState.textareaVal.trim().length > 0
  ) {
    throw new Error(`点击绿色发送按钮未触发提交: afterClick=${JSON.stringify(afterClickState)}`);
  }

  return waitForAssistantTurnComplete(page, scopeRoot, beforeCount + 1, {
    prevPageErrorsLen,
    prevConsoleErrorsLen,
    timeoutMs,
    allowErrorStatus,
  });
};

const launchIsolatedElectron = async () => {
  const childEnv = { ...process.env };
  delete childEnv.VITE_DEV_SERVER_URL;
  childEnv.LM_USER_DATA_DIR = tempUserDataDir;
  childEnv.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

  const app = await electron.launch({
    executablePath: String(electronBinary),
    args: ['.'],
    cwd: repoRoot,
    env: childEnv,
    timeout: 45_000,
  });

  const proc = app.process();
  proc?.stderr?.on('data', (chunk) => {
    const text = String(chunk).trim();
    if (text) {
      mainStderrLines.push(text);
      console.error(`[MAIN_STDERR] ${text.slice(0, 300)}`);
    }
  });

  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
    console.error(`[PAGE_ERROR] ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      consoleErrors.push(text);
      console.error(`[CONSOLE_ERROR] ${text.slice(0, 300)}`);
    }
  });

  return { app, page };
};

const getWorkbenchRoot = (page) => page.locator('.aiwb-workspace[data-surface-mode="workbench"]').first();

const navigateToAIWorkbench = async (page) => {
  const aiNav = page.locator('[data-testid="sidebar-nav-11"]').first();
  await aiNav.waitFor({ state: 'visible', timeout: 25_000 });
  await aiNav.click();
  const wb = getWorkbenchRoot(page);
  await wb.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 25_000 });
  await page.waitForTimeout(700);
  return wb;
};

const startNewConversation = async (page) => {
  const wb = getWorkbenchRoot(page);
  const sidebar = wb.locator('[data-testid="ai-chat-sidebar"]').first();
  const isOpen = (await sidebar.getAttribute('data-open').catch(() => null)) === 'true';
  if (!isOpen) {
    await wb.locator('[data-testid="ai-chat-sidebar-toggle"]').first().click();
    await page.waitForTimeout(350);
  }
  await wb.locator('[data-testid="ai-chat-sidebar-new"]').first().click();
  await page.waitForFunction(
    () => {
      const node = document.querySelector('.aiwb-workspace[data-surface-mode="workbench"]');
      return Boolean(node) && node.querySelectorAll('.aiwb-msg--assistant').length === 0;
    },
    { timeout: 10_000 },
  );
  await page.waitForTimeout(450);
};

const setColorMode = async (page, targetDark) => {
  const btn = page.locator('[data-testid="sidebar-color-mode-toggle"]').first();
  await btn.waitFor({ state: 'visible', timeout: 10_000 });
  const pressed = (await btn.getAttribute('aria-pressed')) === 'true';
  if (pressed !== targetDark) {
    await btn.click();
    await page.waitForFunction(
      (expected) => {
        const el = document.querySelector('[data-testid="sidebar-color-mode-toggle"]');
        return el?.getAttribute('aria-pressed') === String(expected);
      },
      targetDark,
      { timeout: 8_000 },
    );
    await page.waitForTimeout(500);
  }
};

const runScenario = async (page, id, title, screenshotName, fn) => {
  try {
    await fn();
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await page.screenshot({ path: path.join(screenshotsDir, `debug-fail-${id}.png`) }).catch(() => {});
    recordScenario(id, title, false, `异常中断: ${errMsg.slice(0, 320)}`, `debug-fail-${id}.png`);
  }
};

let electronApp = null;
let mock429Server = null;

try {
  const initialLaunch = await launchIsolatedElectron();
  electronApp = initialLaunch.app;
  let page = initialLaunch.page;

  await page.evaluate(
    async ({ apiKey, baseUrl, model, providerPreset }) => {
      await window.electronAPI.aiSecretSave(apiKey);
      const snapshot = await window.electronAPI.dbRead();
      const nextSettings = {
        ...(snapshot?.settings ?? {}),
        appearance: {
          ...(snapshot?.settings?.appearance ?? {}),
          colorMode: 'light',
        },
        ai: {
          ...(snapshot?.settings?.ai ?? {}),
          providerPreset,
          baseUrl,
          model,
          enableStreaming: true,
          allowWellnessWrites: true,
          replyLength: 'detailed',
        },
      };
      await window.electronAPI.dbUpdate('settings', nextSettings);
    },
    {
      apiKey: resolvedConfig.apiKey,
      baseUrl: resolvedConfig.baseUrl,
      model: resolvedConfig.model,
      providerPreset: resolvedConfig.providerPreset,
    },
  );

  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });

  // =========================================================================
  // UI-22：深色模式全套 AI 界面、对比度与待确认卡片验收
  // =========================================================================
  await runScenario(page, 'UI-22', '深色模式下 AI 欢迎页、表格/代码/公式渲染、可读对比度与待确认卡验收', '02-ui22-dark-chat.png', async () => {
    await setColorMode(page, true);
    const wb = await navigateToAIWorkbench(page);
    await startNewConversation(page);
    await page.screenshot({ path: path.join(screenshotsDir, '01-ui22-dark-welcome.png') });

    await sendChatMessage(
      page,
      wb,
      '请用一段极简回答展示三样内容（不要调用工具）：1) 一个两行两列的 Markdown 表格；2) 一个 3 行 Python 示例块；3) 二次方程求根公式（用 $$...$$）。',
    );
    await page.screenshot({ path: path.join(screenshotsDir, '02-ui22-dark-chat.png') });

    const visualMetrics = await wb.evaluate((el) => {
      const parseRgb = (css) => {
        const m = String(css || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (!m) return null;
        return [Number(m[1]), Number(m[2]), Number(m[3])];
      };
      const lum = (rgb) => {
        if (!rgb) return null;
        return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
      };
      const wsStyle = getComputedStyle(el);
      const bodyStyle = getComputedStyle(document.body);
      const msgs = el.querySelectorAll('.aiwb-msg--assistant');
      const lastMsg = msgs[msgs.length - 1];
      const textNode = lastMsg?.querySelector('.aiwb-msg__rich p, .aiwb-msg__rich, .aiwb-msg__text');
      const textStyle = textNode ? getComputedStyle(textNode) : null;
      const wsBgLum = lum(parseRgb(wsStyle.backgroundColor));
      const bodyBgLum = lum(parseRgb(bodyStyle.backgroundColor));
      const effectiveBgLum = (wsBgLum !== null && wsBgLum > 0) ? wsBgLum : bodyBgLum;
      const textLum = lum(parseRgb(textStyle?.color));
      const contrastReadable = effectiveBgLum !== null && textLum !== null
        ? Math.abs(textLum - effectiveBgLum) >= 0.35
        : false;
      const hasTable = Boolean(lastMsg?.querySelector('table'));
      const hasCode = Boolean(lastMsg?.querySelector('pre code, .aiwb-code'));
      const hasKatex = Boolean(lastMsg?.querySelector('.katex'));
      return {
        darkBtnPressed: document.querySelector('[data-testid="sidebar-color-mode-toggle"]')?.getAttribute('aria-pressed'),
        wsBg: wsStyle.backgroundColor,
        bodyBg: bodyStyle.backgroundColor,
        textColor: textStyle?.color ?? null,
        effectiveBgLum,
        textLum,
        contrastReadable,
        hasTable,
        hasCode,
        hasKatex,
      };
    });

    await sendChatMessage(
      page,
      wb,
      '帮我在学习笔记目录新建一篇笔记 `study/v7-dark-card-test.md`，内容写：深色模式确认卡测试。',
    );
    const card = wb.locator('[data-testid^="ai-agent-pending-approval-"]').first();
    await card.waitFor({ state: 'visible', timeout: 15_000 });
    await page.screenshot({ path: path.join(screenshotsDir, '03-ui22-dark-approval.png') });
    const rejectBtn = card.getByRole('button', { name: '取消操作' }).first();
    await rejectBtn.click();
    await page.waitForTimeout(700);

    const passed = visualMetrics.darkBtnPressed === 'true'
      && (visualMetrics.effectiveBgLum ?? 1) < 0.35
      && visualMetrics.contrastReadable
      && visualMetrics.hasTable
      && visualMetrics.hasCode
      && visualMetrics.hasKatex;

    recordScenario(
      'UI-22',
      '深色模式下 AI 欢迎页、表格/代码/公式渲染、可读对比度与待确认卡验收',
      passed,
      `深色态=${visualMetrics.darkBtnPressed}, 背景亮度=${visualMetrics.effectiveBgLum?.toFixed(2)}, 文字亮度=${visualMetrics.textLum?.toFixed(2)}, 对比清晰=${visualMetrics.contrastReadable}, 表格=${visualMetrics.hasTable}, 代码块=${visualMetrics.hasCode}, 公式=${visualMetrics.hasKatex}`,
      '02-ui22-dark-chat.png',
      visualMetrics,
    );
  });

  // =========================================================================
  // UI-23：剩余 2 个业务页（项目陪跑 + 日记库）深色模式悬浮球与侧边抽屉验收
  // =========================================================================
  await runScenario(page, 'UI-23', '剩余「项目陪跑」与「日记库」两页 AI 悬浮球与抽屉联动验收', '04-ui23-project-drawer-dark.png', async () => {
    const pagesToCheck = [
      {
        navTestId: 'sidebar-nav-12',
        pageLabel: '项目陪跑',
        question: '帮我查一下毕业论文这个项目目前的完成进度是多少？',
        checkReply: (text) => text.includes('45') || text.includes('毕业论文'),
        screenshot: '04-ui23-project-drawer-dark.png',
      },
      {
        navTestId: 'sidebar-nav-9',
        switchToJournals: true,
        pageLabel: '日记库',
        question: '帮我查一下我 2026-12-09 和 2026-12-10 的日记里写了什么心情或总结？',
        checkReply: (text) => text.length >= 20 && !/找不到任何日记|没有权限/.test(text),
        screenshot: '05-ui23-journal-drawer-dark.png',
      },
    ];

    const subResults = [];
    for (const item of pagesToCheck) {
      await page.locator(`[data-testid="${item.navTestId}"]`).first().click();
      await page.waitForTimeout(900);
      if (item.switchToJournals) {
        const journalTab = page.locator('[data-notes-lib="journals"]').first();
        if (await journalTab.isVisible().catch(() => false)) {
          await journalTab.click();
          await page.waitForTimeout(900);
        }
      }

      const floatBtn = page.locator('[data-testid="global-ai-float-button"]').first();
      const hasFloatBtn = await floatBtn.isVisible().catch(() => false);
      if (!hasFloatBtn) {
        await page.screenshot({ path: path.join(screenshotsDir, item.screenshot) });
        subResults.push({ page: item.pageLabel, hasFloatBtn: false });
        continue;
      }

      await floatBtn.click();
      const drawerRoot = page.locator('.aiwb-workspace[data-surface-mode="drawer"]').first();
      await drawerRoot.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(450);

      const layoutMetrics = await drawerRoot.evaluate((el) => {
        const dr = el.getBoundingClientRect();
        const composer = el.querySelector('.aiwb-composer')?.getBoundingClientRect();
        const sendBtn = el.querySelector('button[aria-label="发送"]')?.getBoundingClientRect();
        return {
          composerInside: Boolean(composer && composer.left >= dr.left - 1 && composer.right <= dr.right + 1),
          sendInside: Boolean(sendBtn && sendBtn.left >= dr.left - 1 && sendBtn.right <= dr.right + 1),
        };
      });

      const snap = await sendChatMessage(page, drawerRoot, item.question);
      await page.screenshot({ path: path.join(screenshotsDir, item.screenshot) });

      const closeBtn = page.locator('[data-testid="ai-drawer-close-button"]').first();
      await closeBtn.click();
      await page.waitForFunction(
        () => document.querySelectorAll('.ant-drawer.ant-drawer-open').length === 0,
        { timeout: 5_000 },
      ).catch(() => {});
      await page.waitForTimeout(450);
      const closedCleanly = (await page.locator('.ant-drawer.ant-drawer-open').count()) === 0;

      subResults.push({
        page: item.pageLabel,
        hasFloatBtn: true,
        layoutOk: layoutMetrics.composerInside && layoutMetrics.sendInside,
        replyMatched: item.checkReply(snap.bodyText),
        clean: !TECH_LEAK_REGEX.test(snap.bodyText),
        closedCleanly,
        replyPreview: snap.bodyText.slice(0, 80),
      });
    }

    await setColorMode(page, false);

    const passed = subResults.length === 2
      && subResults.every((r) => r.hasFloatBtn && r.layoutOk && r.replyMatched && r.clean && r.closedCleanly);

    recordScenario(
      'UI-23',
      '剩余「项目陪跑」与「日记库」两页 AI 悬浮球与抽屉联动验收',
      passed,
      JSON.stringify(subResults),
      '04-ui23-project-drawer-dark.png',
      { subResults },
    );
  });

  // =========================================================================
  // UI-24：「发起本周复盘」隐私确认弹窗全链路实机验收
  // =========================================================================
  await runScenario(page, 'UI-24', '点击「本周复盘」触发数据隐私确认弹窗、勾选日记摘要并完整生成复盘', '07-ui24-reflection-done.png', async () => {
    const wb = await navigateToAIWorkbench(page);
    await startNewConversation(page);

    const startReflectionBtn = wb.locator('button[aria-label="发起本周复盘"]').first();
    await startReflectionBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await startReflectionBtn.click();

    const modal = page.locator('[data-testid="reflection-consent-modal"]').first();
    await modal.waitFor({ state: 'visible', timeout: 10_000 });
    const coverageVisible = await modal.locator('[data-testid="reflection-consent-coverage"]').first().isVisible();
    const journalToggle = modal.locator('[data-testid="reflection-consent-journal-toggle"]').first();
    const defaultUnchecked = !(await journalToggle.isChecked().catch(() => true));
    await page.screenshot({ path: path.join(screenshotsDir, '06-ui24-reflection-modal.png') });

    // 先点一次「先不复盘」验证取消不触发生成
    await modal.getByRole('button', { name: '先不复盘' }).first().click();
    await modal.waitFor({ state: 'hidden', timeout: 8_000 });
    const msgCountAfterCancel = await wb.locator('.aiwb-msg--assistant').count();

    // 再次点击「发起本周复盘」，勾选附带日记摘要并确认发起（DSCheckbox 原生 input 为 0x0 pointer-events:none，真实用户点击 label）
    await startReflectionBtn.click();
    await modal.waitFor({ state: 'visible', timeout: 10_000 });
    await modal.locator('label.lm-ds-checkbox').first().click();
    await page.waitForTimeout(200);
    const checkedNow = await modal.locator('[data-testid="reflection-consent-journal-toggle"]').first().isChecked().catch(() => false);
    await modal.locator('[data-testid="reflection-consent-confirm"]').first().click();
    await modal.waitFor({ state: 'hidden', timeout: 10_000 });

    const snap = await waitForAssistantTurnComplete(page, wb, 1, {
      prevPageErrorsLen: pageErrors.length,
      prevConsoleErrorsLen: consoleErrors.length,
      timeoutMs: 110_000,
    });
    await page.screenshot({ path: path.join(screenshotsDir, '07-ui24-reflection-done.png') });

    const noEmDash = !snap.bodyText.includes('——');
    const noTechLeak = !TECH_LEAK_REGEX.test(snap.bodyText);
    const hasBody = snap.bodyText.trim().length >= 80;

    const passed = coverageVisible
      && defaultUnchecked
      && msgCountAfterCancel === 0
      && checkedNow
      && hasBody
      && noEmDash
      && noTechLeak;

    recordScenario(
      'UI-24',
      '点击「本周复盘」触发数据隐私确认弹窗、勾选日记摘要并完整生成复盘',
      passed,
      `覆盖列表可见=${coverageVisible}, 默认不勾选日记=${defaultUnchecked}, 取消后零发送=${msgCountAfterCancel === 0}, 勾选生效=${checkedNow}, 正文长度=${snap.bodyText.length}, 无长破折号=${noEmDash}, 无技术词=${noTechLeak}`,
      '07-ui24-reflection-done.png',
    );
  });

  // =========================================================================
  // UI-25：联网增强开关 + 思考强度切换 + 右侧手动「整理沉淀」按钮验收
  // =========================================================================
  await runScenario(page, 'UI-25', '联网增强开关、思考强度四档切换与记忆面板「整理沉淀」实机验收', '08-ui25-controls-memory.png', async () => {
    const wb = await navigateToAIWorkbench(page);
    await startNewConversation(page);

    const webBtn = wb.locator('button[aria-label="联网增强"]').first();
    const initialPressed = (await webBtn.getAttribute('aria-pressed')) === 'true';
    await webBtn.click();
    await page.waitForTimeout(200);
    const toggledPressed = (await webBtn.getAttribute('aria-pressed')) === 'true';
    await webBtn.click();
    await page.waitForTimeout(200);
    const restoredPressed = (await webBtn.getAttribute('aria-pressed')) === 'true';

    const effortTrigger = wb.locator('[data-testid="ai-chat-effort-trigger"]').first();
    await effortTrigger.click();
    const effortMenu = wb.locator('[data-testid="ai-chat-effort-menu"]').first();
    await effortMenu.waitFor({ state: 'visible', timeout: 5_000 });
    await effortMenu.locator('[data-effort="high"]').first().click();
    await page.waitForTimeout(200);
    const highLabel = ((await effortTrigger.textContent()) ?? '').trim();

    await effortTrigger.click();
    await effortMenu.waitFor({ state: 'visible', timeout: 5_000 });
    await effortMenu.locator('[data-effort="default"]').first().click();
    await page.waitForTimeout(200);
    const defaultLabel = ((await effortTrigger.textContent()) ?? '').trim();

    const memPanel = wb.locator('[data-testid="ai-profile-memory-panel"]').first();
    if (!(await memPanel.isVisible().catch(() => false))) {
      await wb.locator('[data-testid="ai-topbar-memory-btn"]').first().click();
      await memPanel.waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(450);
    }

    const consolidateBtn = memPanel.getByRole('button', { name: /整理沉淀/ }).first();
    await consolidateBtn.waitFor({ state: 'visible', timeout: 8_000 });
    await consolidateBtn.click();

    await page.waitForFunction(
      () => {
        const panel = document.querySelector('[data-testid="ai-profile-memory-panel"]');
        if (!panel) return false;
        const buttons = Array.from(panel.querySelectorAll('button'));
        const activeBtn = buttons.find((b) => /整理中|整理沉淀/.test(b.textContent || ''));
        return Boolean(activeBtn) && !(activeBtn.textContent || '').includes('整理中') && !activeBtn.disabled;
      },
      { timeout: 65_000 },
    );
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(screenshotsDir, '08-ui25-controls-memory.png') });

    const sectionsIntact = await memPanel.locator('[data-testid="ai-memory-section-profile"]').isVisible()
      && await memPanel.locator('[data-testid="ai-memory-section-memories"]').isVisible();
    const webToggleOk = initialPressed !== toggledPressed && restoredPressed === initialPressed;
    const effortSwitchOk = highLabel.includes('高') && defaultLabel.includes('默认');

    const passed = webToggleOk && effortSwitchOk && sectionsIntact;
    recordScenario(
      'UI-25',
      '联网增强开关、思考强度四档切换与记忆面板「整理沉淀」实机验收',
      passed,
      `联网切换=${webToggleOk}(${initialPressed}->${toggledPressed}->${restoredPressed}), 思考切换=${effortSwitchOk}(${highLabel}->${defaultLabel}), 整理沉淀后面板正常=${sectionsIntact}`,
      '08-ui25-controls-memory.png',
    );
  });

  // =========================================================================
  // UI-26：完整关闭并重启桌面应用后的会话、设置与记忆持久恢复验收
  // =========================================================================
  await runScenario(page, 'UI-26', '完全关闭并重启桌面应用后聊天记录、开关状态与数据追问连续性验收', '09-ui26-after-restart.png', async () => {
    const wb = await navigateToAIWorkbench(page);
    await startNewConversation(page);

    // 设置简洁篇幅 + 打开联网开关 + 真实写一条待办，等待落盘后关闭整个桌面端
    const replyTrigger = wb.locator('[data-testid="ai-chat-reply-length-trigger"]').first();
    await replyTrigger.click();
    await wb.locator('[data-testid="ai-chat-reply-length-menu"] [data-reply-length="concise"]').first().click();
    await page.waitForTimeout(250);

    const webBtn = wb.locator('button[aria-label="联网增强"]').first();
    if ((await webBtn.getAttribute('aria-pressed')) !== 'true') {
      await webBtn.click();
      await page.waitForTimeout(250);
    }

    await sendChatMessage(page, wb, '请帮我建一条明天上午十一点的待办『第五批重启验证』，只需十一点。');
    await page.waitForTimeout(1_000);

    const taskCreatedBeforeRestart = await page.evaluate(async () => {
      const db = await window.electronAPI.dbRead();
      return (db.tasks ?? []).some(
        (t) => !t.deletedAt && String(t.title || '').includes('第五批重启验证'),
      );
    });

    // 关闭 Electron 应用并用同一 tempUserDataDir 冷启动重启
    await electronApp.close();
    electronApp = null;
    await new Promise((r) => setTimeout(r, 1_500));

    const relaunch = await launchIsolatedElectron();
    electronApp = relaunch.app;
    page = relaunch.page;

    const wbAfter = await navigateToAIWorkbench(page);
    const sidebarAfter = wbAfter.locator('[data-testid="ai-chat-sidebar"]').first();
    if ((await sidebarAfter.getAttribute('data-open').catch(() => null)) !== 'true') {
      await wbAfter.locator('[data-testid="ai-chat-sidebar-toggle"]').first().click();
      await page.waitForTimeout(400);
    }

    const sessionListText = (await sidebarAfter.textContent()) ?? '';
    const centerPaneText = await wbAfter.evaluate(
      (el) => (el.querySelector('.aiwb-stream')?.textContent ?? ''),
    );
    const autoRestoredActiveSession = centerPaneText.includes('第五批重启验证');
    const restoredReplyLen = ((await wbAfter.locator('[data-testid="ai-chat-reply-length-trigger"]').first().textContent()) ?? '').trim();
    const restoredWebPressed = await wbAfter.locator('button[aria-label="联网增强"]').first().getAttribute('aria-pressed');

    const followUpSnap = await sendChatMessage(page, wbAfter, '我刚才让你建的「第五批重启验证」待办排在明天几点？');
    await page.screenshot({ path: path.join(screenshotsDir, '09-ui26-after-restart.png') });

    const followUpRecognized = /11|十一点/.test(followUpSnap.bodyText);
    const passed = taskCreatedBeforeRestart
      && autoRestoredActiveSession
      && restoredReplyLen.includes('简洁')
      && restoredWebPressed === 'true'
      && followUpRecognized;

    recordScenario(
      'UI-26',
      '完全关闭并重启桌面应用后聊天记录、开关状态与数据追问连续性验收',
      passed,
      `重启前已写库=${taskCreatedBeforeRestart}, 重启后自动回原会话=${autoRestoredActiveSession}, 边栏可见=${sessionListText.includes('第五批重启验证')}, 重启后篇幅=${restoredReplyLen}, 联网态=${restoredWebPressed}, 重启后追问准确=${followUpRecognized}`,
      '09-ui26-after-restart.png',
    );
  });

  // =========================================================================
  // UI-27：真实故障模拟与恢复（本地 HTTP 429 限流 -> 大白话报错且不卡死 -> 恢复正常）
  // =========================================================================
  await runScenario(page, 'UI-27', '接口 429 限流报错时展示中文大白话提示、不卡死且切回配置后立刻恢复', '11-ui27-recovered.png', async () => {
    mock429Server = http.createServer((_req, res) => {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Rate limit exceeded during UI-27 fault simulation' } }));
    });
    await new Promise((resolve) => mock429Server.listen(0, '127.0.0.1', resolve));
    const addr = mock429Server.address();
    const mockBaseUrl = `http://127.0.0.1:${addr.port}/v1`;

    // 暂时切到自定义兼容接口指向本地 429 模拟服务
    await page.evaluate(async (faultUrl) => {
      const snapshot = await window.electronAPI.dbRead();
      await window.electronAPI.dbUpdate('settings', {
        ...(snapshot?.settings ?? {}),
        ai: {
          ...(snapshot?.settings?.ai ?? {}),
          providerPreset: 'custom-openai-compatible',
          baseUrl: faultUrl,
          model: 'mock-rate-limit-model',
          enableStreaming: false,
        },
      });
    }, mockBaseUrl);
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });

    const wbFault = await navigateToAIWorkbench(page);
    await startNewConversation(page);

    const prevConsoleLen = consoleErrors.length;
    const prevPageLen = pageErrors.length;
    const errorSnap = await sendChatMessage(page, wbFault, '帮我查一下今天还有什么任务', {
      allowErrorStatus: true,
      timeoutMs: 45_000,
    });
    await page.screenshot({ path: path.join(screenshotsDir, '10-ui27-http429-error.png') });

    const uiStopGone = !(await wbFault.locator('[data-testid="ai-chat-stop"]').first().isVisible().catch(() => false));
    const faultText = await wbFault.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      const last = msgs[msgs.length - 1];
      const text = (last?.textContent || '').trim();
      const target = '请求太频繁了，请稍等片刻再试。';
      const occurrences = target ? text.split(target).length - 1 : 0;
      return {
        status: last?.querySelector('.aiwb-msg__meta')?.getAttribute('data-status') ?? '',
        text,
        occurrences,
      };
    });
    const hasReadableChineseError =
      faultText.text.length > 0
      && faultText.occurrences === 1
      && /[\u4e00-\u9fa5]/.test(faultText.text)
      && !/at\s+Object\.|UnhandledPromiseRejection|ECONNRESET/.test(faultText.text)
      && !TECH_LEAK_REGEX.test(faultText.text);

    // 切回真实可用模型配置并验证立刻恢复
    await page.evaluate(
      async ({ baseUrl, model, providerPreset }) => {
        const snapshot = await window.electronAPI.dbRead();
        await window.electronAPI.dbUpdate('settings', {
          ...(snapshot?.settings ?? {}),
          ai: {
            ...(snapshot?.settings?.ai ?? {}),
            providerPreset,
            baseUrl,
            model,
            enableStreaming: true,
            replyLength: 'concise',
          },
        });
      },
      {
        baseUrl: resolvedConfig.baseUrl,
        model: resolvedConfig.model,
        providerPreset: resolvedConfig.providerPreset,
      },
    );
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });

    const wbRecovered = await navigateToAIWorkbench(page);
    await startNewConversation(page);
    const recoveredSnap = await sendChatMessage(page, wbRecovered, '你好，用一句话报出今天的日期就行');
    await page.screenshot({ path: path.join(screenshotsDir, '11-ui27-recovered.png') });

    const recoveredOk = recoveredSnap.bodyText.length > 0 && recoveredSnap.lastStatus !== 'error';
    // 注意：429 模拟本身可能触发 Chromium 网络层 console error，因此只记录而不把它算成未知崩溃
    const newPageErrsDuringFault = pageErrors.slice(prevPageLen);
    const newConsoleErrsCount = consoleErrors.length - prevConsoleLen;

    const passed = uiStopGone && hasReadableChineseError && recoveredOk && newPageErrsDuringFault.length === 0;
    recordScenario(
      'UI-27',
      '接口 429 限流报错时展示中文大白话提示、不卡死且切回配置后立刻恢复',
      passed,
      `停止按钮已退出=${uiStopGone}, 中文可读报错(仅出现${faultText.occurrences}次)=${hasReadableChineseError}(status=${faultText.status}, "${faultText.text.slice(0, 70)}"), 恢复正常=${recoveredOk}, 页面未捕获异常=${newPageErrsDuringFault.length}, 模拟期间控制台条目=${newConsoleErrsCount}`,
      '11-ui27-recovered.png',
      { errorSnap, faultText },
    );
  });
} finally {
  if (mock429Server) {
    await new Promise((resolve) => mock429Server.close(resolve));
  }
  if (electronApp) {
    await electronApp.close().catch(() => {});
  }
}

const realHashesAfter = Object.fromEntries(
  realFilesToGuard.map((filePath) => [filePath, hashFileIfExists(filePath)]),
);
const realDataUntouched = realFilesToGuard.every(
  (filePath) => realHashesBefore[filePath] === realHashesAfter[filePath],
);

const summary = {
  generatedAt: new Date().toISOString(),
  anchorDate: EVAL_ANCHOR_DATE,
  model: `${resolvedConfig.providerPreset}/${resolvedConfig.model}`,
  isolatedUserDataDir: tempUserDataDir,
  seedSummary,
  scenarios,
  passedCount: scenarios.filter((s) => s.passed).length,
  totalCount: scenarios.length,
  consoleErrors,
  pageErrors,
  mainStderrLines,
  realDataGuard: {
    realAppDir,
    realHashesBefore,
    realHashesAfter,
    realDataUntouched,
  },
};

const outJson = path.join(outDir, 'ui-e2e-batch5-results.json');
writeFileSync(outJson, JSON.stringify(summary, null, 2), 'utf8');
console.log(`[ui-e2e-b5] 完成：${summary.passedCount}/${summary.totalCount} 通过 | 真实数据零改动=${realDataUntouched} | 报告 JSON=${outJson}`);
