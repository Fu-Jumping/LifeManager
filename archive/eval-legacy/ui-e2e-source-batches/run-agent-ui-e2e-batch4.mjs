// LifeManager 真实桌面窗口（UI E2E 第 4 批：UI-18 篇幅联动与流式润色 / UI-19 确认卡行内修改落盘 / UI-20 笔记专注统计三页抽屉 / UI-21 本地完整备份与恢复）
// 运行前需先执行 `npx vite build`。全程使用 LM_USER_DATA_DIR 隔离目录，零接触用户真实数据。
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const screenshotsDir = path.join(outDir, 'ui-e2e-batch4');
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
  console.error('[ui-e2e-b4] 未检测到测试 API 密钥（LM_EVAL_API_KEY / .env.eval.local）。');
  process.exit(1);
}

const tempUserDataDir = mkdtempSync(path.join(tmpdir(), 'lm-ui-e2e-b4-'));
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
  console.log(`[ui-e2e-b4] ${id} (${passed ? 'PASS' : 'FAIL'}): ${title} -> ${details}`);
};

const waitForAssistantTurnComplete = async (
  page,
  scopeRoot,
  targetAssistantCount,
  { prevPageErrorsLen, prevConsoleErrorsLen, timeoutMs = 85_000, onPoll = null } = {},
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
      const richNodes = lastMsg ? Array.from(lastMsg.querySelectorAll('.aiwb-msg__rich, .aiwb-msg__text')) : [];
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

    if (onPoll && snap.enough) {
      onPoll(snap);
    }

    if (snap.hasStopBtn || snap.enough) {
      everStartedBusy = true;
    }

    if (snap.hasSendBtn && !snap.hasStopBtn && snap.enough && snap.lastStatus !== 'streaming') {
      await page.waitForTimeout(900);
      return;
    }

    const elapsed = Date.now() - start;
    const newPageErrs = pageErrors.slice(prevPageErrorsLen ?? 0);
    const newConsoleErrs = consoleErrors.slice(prevConsoleErrorsLen ?? 0);

    if (elapsed > 4_000 && !everStartedBusy && snap.hasSendBtn && !snap.hasStopBtn && !snap.enough) {
      throw new Error(
        `发送后 4 秒未进入生成态也无助手回复 (pageErrors=${JSON.stringify(newPageErrs)}, consoleErrors=${JSON.stringify(newConsoleErrs)})`,
      );
    }

    await page.waitForTimeout(onPoll ? 120 : 800);
  }

  throw new Error(`等待助手回复超时 (${timeoutMs}ms)`);
};

const sendChatMessage = async (page, scopeRoot, text, { timeoutMs = 85_000, onPoll = null } = {}) => {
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

  if (onPoll) {
    await page.waitForTimeout(150);
  } else {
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
  }

  await waitForAssistantTurnComplete(page, scopeRoot, beforeCount + 1, {
    prevPageErrorsLen,
    prevConsoleErrorsLen,
    timeoutMs,
    onPoll,
  });
};

const runScenario = async (page, id, title, screenshotName, fn) => {
  try {
    await fn();
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await page.screenshot({ path: path.join(screenshotsDir, `debug-fail-${id}.png`) }).catch(() => {});
    recordScenario(id, title, false, `异常中断: ${errMsg.slice(0, 300)}`, `debug-fail-${id}.png`);
  }
};

const openSettingsModal = async (page) => {
  const settingsBtn = page.locator('button[aria-label="打开设置"]').first();
  if (await settingsBtn.isVisible().catch(() => false)) {
    await settingsBtn.click();
  } else {
    const userEntry = page.locator('[data-testid="lm-sidebar-user-entry"]').first();
    await userEntry.waitFor({ state: 'visible', timeout: 15_000 });
    await userEntry.click();
  }
  const modalShell = page.locator('[data-testid="user-options-paper-shell"]').first();
  await modalShell.waitFor({ state: 'visible', timeout: 15_000 });
  return modalShell;
};

const setGlobalReplyLengthViaSettings = async (page, optionTextPrefix) => {
  const modalShell = await openSettingsModal(page);

  await page.locator('#user-options-tab-ai').click();
  await page.waitForTimeout(450);

  const selectBox = modalShell.locator('[data-testid="ai-settings-reply-length"]').first();
  await selectBox.scrollIntoViewIfNeeded();
  await selectBox.click();
  await page.waitForTimeout(350);

  const option = page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: optionTextPrefix })
    .first();
  await option.waitFor({ state: 'visible', timeout: 10_000 });
  await option.click();
  await page.waitForTimeout(350);

  const saveBtn = modalShell.locator('button[aria-label="保存设置"]').first();
  await saveBtn.click();
  await modalShell.waitFor({ state: 'hidden', timeout: 15_000 });
  await page.waitForTimeout(500);
  return page.evaluate(async () => {
    const db = await window.electronAPI.dbRead();
    return db?.settings?.ai?.replyLength ?? null;
  });
};

let electronApp = null;
try {
  const childEnv = { ...process.env };
  delete childEnv.VITE_DEV_SERVER_URL;
  childEnv.LM_USER_DATA_DIR = tempUserDataDir;
  childEnv.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

  electronApp = await electron.launch({
    executablePath: String(electronBinary),
    args: ['.'],
    cwd: repoRoot,
    env: childEnv,
    timeout: 45_000,
  });

  const proc = electronApp.process();
  proc?.stderr?.on('data', (chunk) => {
    const text = String(chunk).trim();
    if (text) {
      mainStderrLines.push(text);
      console.error(`[MAIN_STDERR] ${text.slice(0, 300)}`);
    }
  });

  const page = await electronApp.firstWindow();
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

  await page.evaluate(
    async ({ apiKey, baseUrl, model, providerPreset }) => {
      await window.electronAPI.aiSecretSave(apiKey);
      const snapshot = await window.electronAPI.dbRead();
      const nextSettings = {
        ...(snapshot?.settings ?? {}),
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

  const getWorkbenchRoot = () => page.locator('.aiwb-workspace[data-surface-mode="workbench"]').first();

  const navigateToAIWorkbench = async () => {
    const aiNav = page.locator('[data-testid="sidebar-nav-11"]').first();
    await aiNav.waitFor({ state: 'visible', timeout: 25_000 });
    await aiNav.click();
    const wb = getWorkbenchRoot();
    await wb.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 25_000 });
    await page.waitForTimeout(700);
    return wb;
  };

  const startNewConversation = async () => {
    const wb = getWorkbenchRoot();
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

  // =========================================================================
  // UI-18：全局默认篇幅修改同步 + 对话框三档快捷切换 + 流式润色逐字采样校验
  // =========================================================================
  await runScenario(page, 'UI-18', '全局篇幅设置联动、对话框三档快捷切换与流式润色逐字平滑核验', '03-ui18-stream-polish-final.png', async () => {
    const savedReplyLength = await setGlobalReplyLengthViaSettings(page, '简洁');

    const wb = await navigateToAIWorkbench();
    await startNewConversation();

    const trigger = wb.locator('[data-testid="ai-chat-reply-length-trigger"]').first();
    await trigger.waitFor({ state: 'visible', timeout: 10_000 });
    const syncedLabel = (await trigger.textContent()) ?? '';
    const syncedConcise = syncedLabel.includes('简洁');
    await page.screenshot({ path: path.join(screenshotsDir, '01-ui18-settings-sync-concise.png') });

    await sendChatMessage(page, wb, '今天下午看高数看得有点累，脑子转不动了');
    const conciseReply = await wb.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      const last = msgs[msgs.length - 1];
      return Array.from(last?.querySelectorAll('.aiwb-msg__rich, .aiwb-msg__text') ?? [])
        .map((n) => n.textContent || '')
        .join('\n')
        .trim();
    });

    await trigger.click();
    const menu = wb.locator('[data-testid="ai-chat-reply-length-menu"]').first();
    await menu.waitFor({ state: 'visible', timeout: 5_000 });
    await menu.locator('[data-reply-length="balanced"]').first().click();
    await page.waitForTimeout(250);
    const labelAfterBalanced = ((await trigger.textContent()) ?? '').trim();

    await trigger.click();
    await menu.waitFor({ state: 'visible', timeout: 5_000 });
    await menu.locator('[data-reply-length="detailed"]').first().click();
    await page.waitForTimeout(250);
    const labelAfterDetailed = ((await trigger.textContent()) ?? '').trim();
    await page.screenshot({ path: path.join(screenshotsDir, '02-ui18-quick-switch-detailed.png') });

    const streamFrames = [];
    await sendChatMessage(
      page,
      wb,
      '帮我对比一下期末复习时“刷真题”和“啃课本”的区别，并给我三步复习建议，尽量说得自然接地气一些',
      {
        onPoll: (snap) => {
          const text = snap.bodyText || '';
          if (text && (streamFrames.length === 0 || streamFrames[streamFrames.length - 1] !== text)) {
            streamFrames.push(text);
          }
        },
      },
    );

    const finalDetailedReply = await wb.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      const last = msgs[msgs.length - 1];
      return Array.from(last?.querySelectorAll('.aiwb-msg__rich, .aiwb-msg__text') ?? [])
        .map((n) => n.textContent || '')
        .join('\n')
        .trim();
    });
    await page.screenshot({ path: path.join(screenshotsDir, '03-ui18-stream-polish-final.png') });

    let maxRollbackChars = 0;
    for (let i = 1; i < streamFrames.length; i += 1) {
      const prevLen = streamFrames[i - 1].length;
      const curLen = streamFrames[i].length;
      if (curLen < prevLen) {
        maxRollbackChars = Math.max(maxRollbackChars, prevLen - curLen);
      }
    }

    const streamingProgressive = streamFrames.length >= 3;
    const noFlickerOrSwallow = maxRollbackChars <= 6;
    const combinedReplies = `${conciseReply}\n${finalDetailedReply}`;
    const noEmDash = !combinedReplies.includes('——');
    const noNotBut = !/(从来|根本|绝|决|也)?(?:并不是|不是)[^，。！？\n]{1,26}(?:，|,)?[ \t]*而是/u.test(combinedReplies);
    const noTechLeak = !TECH_LEAK_REGEX.test(combinedReplies);
    const quickSwitchOk = labelAfterBalanced.includes('中等') && labelAfterDetailed.includes('详尽');

    // 恢复全局默认篇幅为「详尽」
    await setGlobalReplyLengthViaSettings(page, '详尽');
    await navigateToAIWorkbench();

    const passed = syncedConcise
      && quickSwitchOk
      && streamingProgressive
      && noFlickerOrSwallow
      && noEmDash
      && noNotBut
      && noTechLeak
      && conciseReply.length > 0
      && finalDetailedReply.length > 0;

    recordScenario(
      'UI-18',
      '全局篇幅设置联动、对话框三档快捷切换与流式润色逐字平滑核验',
      passed,
      `库内保存篇幅=${savedReplyLength}, 全局同步简洁=${syncedConcise}(${syncedLabel.trim()}), 快捷切换=${quickSwitchOk}(${labelAfterBalanced}->${labelAfterDetailed}), 采样帧数=${streamFrames.length}(递增>=3:${streamingProgressive}), 最大回退字符=${maxRollbackChars}(<=6:${noFlickerOrSwallow}), 无长破折号=${noEmDash}, 无不是而是=${noNotBut}, 无技术词=${noTechLeak}`,
      '03-ui18-stream-polish-final.png',
      {
        savedReplyLength,
        conciseLength: conciseReply.length,
        detailedLength: finalDetailedReply.length,
        streamFramesCount: streamFrames.length,
        maxRollbackChars,
      },
    );
  });

  // =========================================================================
  // UI-19：待确认操作卡片在界面上行内修改参数后再点「确认执行」的完整落盘校验
  // =========================================================================
  await runScenario(page, 'UI-19', '待确认卡片行内修改笔记内容后再点击「确认执行」落盘校验', '06-ui19-after-approve.png', async () => {
    const wb = await navigateToAIWorkbench();
    await startNewConversation();

    await sendChatMessage(
      page,
      wb,
      '帮我在学习笔记目录新建一篇笔记 `study/v6-inline-edit-test.md`，内容先写：# 高数错题速查\n\n第一条：使用洛必达法则前先核对未定式条件。',
    );

    const card = wb.locator('[data-testid^="ai-agent-pending-approval-"]').first();
    await card.waitFor({ state: 'visible', timeout: 15_000 });
    await page.screenshot({ path: path.join(screenshotsDir, '04-ui19-pending-before-edit.png') });

    const contentTextarea = card.locator('textarea').first();
    await contentTextarea.waitFor({ state: 'visible', timeout: 10_000 });
    const beforeContent = await contentTextarea.inputValue();
    const inlineAddition = '第二条：用户已在待确认卡片行内手动补充泰勒展开适用阶数校验。';
    const editedContent = `${beforeContent.trimEnd()}\n\n${inlineAddition}`;
    await contentTextarea.fill(editedContent);
    await page.waitForTimeout(250);
    const actualEditedInput = await contentTextarea.inputValue();
    await page.screenshot({ path: path.join(screenshotsDir, '05-ui19-pending-after-edit.png') });

    const approveBtn = card.getByRole('button', { name: '确认执行' }).first();
    await approveBtn.click();
    const approveDeadline = Date.now() + 65_000;
    while (Date.now() < approveDeadline) {
      const snap = await wb.evaluate((el) => ({
        remainingCards: el.querySelectorAll('[data-testid^="ai-agent-pending-approval-"]').length,
        hasStopBtn: Boolean(el.querySelector('[data-testid="ai-chat-stop"]')),
      }));
      if (snap.remainingCards === 0 && !snap.hasStopBtn) {
        break;
      }
      await page.waitForTimeout(800);
    }
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(screenshotsDir, '06-ui19-after-approve.png') });

    const targetNotePath = path.join(tempNotesDir, 'study', 'v6-inline-edit-test.md');
    const noteExists = existsSync(targetNotePath);
    const savedDiskContent = noteExists ? readFileSync(targetNotePath, 'utf8') : '';
    const diskContainsEdited = savedDiskContent.includes('行内手动补充泰勒展开适用阶数校验');
    const approveBtnGone = !(await approveBtn.isVisible().catch(() => false));

    const passed = actualEditedInput.includes('行内手动补充泰勒展开适用阶数校验')
      && noteExists
      && diskContainsEdited
      && approveBtnGone;

    recordScenario(
      'UI-19',
      '待确认卡片行内修改笔记内容后再点击「确认执行」落盘校验',
      passed,
      `输入框已更新=${actualEditedInput.includes('行内手动补充泰勒展开适用阶数校验')}, 磁盘文件存在=${noteExists}, 落盘包含行内修改内容=${diskContainsEdited}, 确认按钮消失=${approveBtnGone}`,
      '06-ui19-after-approve.png',
    );
  });

  // =========================================================================
  // UI-20：补测此前未覆盖页面的 AI 侧边抽屉入口（笔记/日记、专注时钟、数据统计）
  // =========================================================================
  await runScenario(page, 'UI-20', '补测笔记/日记、专注时钟、数据统计三页 AI 侧边抽屉入口与边界', '09-ui20-stats-drawer.png', async () => {
    const pagesToTest = [
      {
        navTestId: 'sidebar-nav-9',
        pageLabel: '笔记',
        question: '帮我查一下本地笔记里有没有讲到 BM25 的内容？',
        checkReply: (text) => /BM25|预分词|thesis/i.test(text),
        screenshot: '07-ui20-notes-drawer.png',
      },
      {
        navTestId: 'sidebar-nav-3',
        pageLabel: '专注',
        question: '帮我查一下 2026-12-10 我一共专注了多少分钟？',
        checkReply: (text) => text.includes('75') || (text.includes('14:00') && text.includes('15:15')),
        screenshot: '08-ui20-focus-drawer.png',
      },
      {
        navTestId: 'sidebar-nav-4',
        pageLabel: '统计',
        question: '帮我核对一下 2026-12-11 今天还有哪两项待办？',
        checkReply: (text) => text.includes('高数错题整理') && text.includes('英语听力精听'),
        screenshot: '09-ui20-stats-drawer.png',
      },
    ];

    const subResults = [];
    for (const item of pagesToTest) {
      await page.locator(`[data-testid="${item.navTestId}"]`).first().click();
      await page.waitForTimeout(900);

      const floatBtn = page.locator('[data-testid="global-ai-float-button"]').first();
      const hasFloatBtn = await floatBtn.isVisible().catch(() => false);
      if (!hasFloatBtn) {
        await page.screenshot({ path: path.join(screenshotsDir, item.screenshot) });
        subResults.push({
          page: item.pageLabel,
          hasAiEntry: false,
          sourceMatched: false,
          layoutOk: false,
          replyMatched: false,
          clean: true,
          closedCleanly: true,
          note: '页面未渲染右下角全局 AI 悬浮球且无页内入口',
        });
        continue;
      }
      await floatBtn.click();

      const drawerRoot = page.locator('.aiwb-workspace[data-surface-mode="drawer"]').first();
      await drawerRoot.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(500);

      const drawerHeaderText = (await page.locator('.ant-drawer').first().textContent()) ?? '';
      const sourceMatched = drawerHeaderText.includes(item.pageLabel);

      const layoutMetrics = await drawerRoot.evaluate((el) => {
        const dr = el.getBoundingClientRect();
        const composer = el.querySelector('.aiwb-composer')?.getBoundingClientRect();
        const sendBtn = el.querySelector('button[aria-label="发送"]')?.getBoundingClientRect();
        const composerInside = Boolean(composer && composer.left >= dr.left - 1 && composer.right <= dr.right + 1);
        const sendInside = Boolean(sendBtn && sendBtn.left >= dr.left - 1 && sendBtn.right <= dr.right + 1);
        return { composerInside, sendInside };
      });

      await sendChatMessage(page, drawerRoot, item.question);
      const replyText = await drawerRoot.evaluate((el) => {
        const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
        return msgs[msgs.length - 1]?.textContent ?? '';
      });
      await page.screenshot({ path: path.join(screenshotsDir, item.screenshot) });

      const closeBtn = page.locator('[data-testid="ai-drawer-close-button"]').first();
      await closeBtn.click();
      await page.waitForFunction(
        () => document.querySelectorAll('.ant-drawer.ant-drawer-open').length === 0,
        { timeout: 5_000 },
      ).catch(() => {});
      await page.waitForTimeout(450);
      const closedCleanly = (await page.locator('.ant-drawer.ant-drawer-open').count()) === 0;

      const replyMatched = item.checkReply(replyText);
      const clean = !TECH_LEAK_REGEX.test(replyText);
      subResults.push({
        page: item.pageLabel,
        hasAiEntry: true,
        sourceMatched,
        layoutOk: layoutMetrics.composerInside && layoutMetrics.sendInside,
        replyMatched,
        clean,
        closedCleanly,
      });
    }

    const passed = subResults.every(
      (r) => r.hasAiEntry && r.sourceMatched && r.layoutOk && r.replyMatched && r.clean && r.closedCleanly,
    );

    recordScenario(
      'UI-20',
      '补测笔记/日记、专注时钟、数据统计三页 AI 侧边抽屉入口与边界',
      passed,
      JSON.stringify(subResults),
      '09-ui20-stats-drawer.png',
      { subResults },
    );
  });

  // =========================================================================
  // UI-21：本地完整备份与恢复后 AI 画像、记忆与聊天记录完整性校验
  // =========================================================================
  await runScenario(page, 'UI-21', '整库「本地备份与恢复」后 AI 画像、记忆与聊天记录完整性校验', '12-ui21-after-restore-verified.png', async () => {
    const wb = await navigateToAIWorkbench();

    // 1. 打开右侧「记忆」面板，通过界面新增 1 条专属画像，确保覆盖当前运行状态
    const memPanel = wb.locator('[data-testid="ai-profile-memory-panel"]').first();
    if (!(await memPanel.isVisible().catch(() => false))) {
      await wb.locator('[data-testid="ai-topbar-memory-btn"]').first().click();
      await memPanel.waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(500);
    }

    await memPanel.locator('[data-testid="ai-profile-add-toggle"]').first().click();
    const addForm = memPanel.locator('[data-testid="ai-profile-add-form"]').first();
    await addForm.waitFor({ state: 'visible', timeout: 8_000 });
    await addForm.getByLabel('偏好名称').fill('饮食禁忌');
    await addForm.getByLabel('偏好内容').fill('绝不吃香菜和海鲜');
    await addForm.getByRole('button', { name: '保存偏好' }).click();
    await page.waitForTimeout(700);

    const beforeBaseline = await page.evaluate(async () => {
      const mem = await window.electronAPI.aiMemoryGetSnapshot({ includeExcluded: true, limit: 200 });
      const db = await window.electronAPI.dbRead();
      return {
        profileCount: (mem.profileFields ?? []).length,
        hasAllergyProfile: (mem.profileFields ?? []).some(
          (f) => f.label === '饮食禁忌' && f.valueText === '绝不吃香菜和海鲜',
        ),
        memoryIds: (mem.memories ?? []).map((m) => m.id).sort(),
        sessionCount: (db.aiChatSessions ?? []).length,
        messageCount: (db.aiChatMessages ?? []).length,
        hasInlineEditMsg: (db.aiChatMessages ?? []).some((m) =>
          String(m.text || '').includes('v6-inline-edit-test.md'),
        ),
      };
    });

    // 2. 在主进程临时将文件保存/打开对话框重定向到隔离临时路径（不绕过界面按钮和业务代码）
    const backupZipPath = path.join(tempUserDataDir, 'v6-ui21-full-backup.zip');
    await electronApp.evaluate(async ({ dialog }, targetPath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: targetPath });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [targetPath] });
    }, backupZipPath);

    // 3. 打开设置 → 数据设置 → 点击「导出完整备份」
    const modalShell = await openSettingsModal(page);
    await page.locator('#user-options-tab-data').click();
    await page.waitForTimeout(450);

    await modalShell.getByRole('button', { name: '导出完整备份' }).click();
    const waitStart = Date.now();
    while (!existsSync(backupZipPath) && Date.now() - waitStart < 15_000) {
      await page.waitForTimeout(250);
    }
    if (!existsSync(backupZipPath)) {
      throw new Error('点击导出完整备份后未生成 ZIP 文件');
    }
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(screenshotsDir, '10-ui21-backup-exported.png') });

    // 解压检查 manifest.json 确认 secretsExcluded === true
    const inspectExtractDir = mkdtempSync(path.join(tmpdir(), 'lm-ui21-zip-'));
    let manifestSummary = null;
    try {
      execFileSync(
        'pwsh',
        ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${backupZipPath}' -DestinationPath '${inspectExtractDir}' -Force`],
        { stdio: 'pipe' },
      );
      const manifest = JSON.parse(readFileSync(path.join(inspectExtractDir, 'manifest.json'), 'utf8'));
      manifestSummary = {
        secretsExcluded: manifest.secretsExcluded,
        summary: manifest.summary,
      };
    } finally {
      rmSync(inspectExtractDir, { recursive: true, force: true });
    }

    // 4. 在设置页点击「清除所有数据」模拟彻底数据丢失，并额外清除 SQLite v2 画像/记忆以验证全量恢复能力
    await modalShell.getByRole('button', { name: '清除所有数据' }).click();
    const dangerInput = page.locator('input[placeholder="删除"]').first();
    await dangerInput.waitFor({ state: 'visible', timeout: 10_000 });
    await dangerInput.fill('删除');
    await page.waitForTimeout(200);
    await page.getByRole('button', { name: '清除数据' }).click();

    await page.waitForTimeout(1_400);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });
    await page.waitForTimeout(600);

    // 额外通过官方 API 篡改/清除 SQLite v2 中该测试画像并遗忘已有记忆（模拟整库损毁）
    await page.evaluate(async () => {
      const mem = await window.electronAPI.aiMemoryGetSnapshot({ includeExcluded: true, limit: 200 });
      for (const item of mem.memories ?? []) {
        await window.electronAPI.aiMemoryForget({ id: item.id, reason: 'UI-21 wipe simulation' });
      }
      const allergyField = (mem.profileFields ?? []).find((f) => f.label === '饮食禁忌');
      if (allergyField) {
        await window.electronAPI.aiProfileUpsert({
          fieldKey: allergyField.fieldKey,
          category: allergyField.category,
          label: allergyField.label,
          valueText: '【已被篡改清空】',
        });
      }
    });

    const clearedCheck = await page.evaluate(async () => {
      const mem = await window.electronAPI.aiMemoryGetSnapshot({ includeExcluded: true, limit: 200 });
      const db = await window.electronAPI.dbRead();
      return {
        sessionsAfterClear: (db.aiChatSessions ?? []).length,
        memoriesAfterClear: (mem.memories ?? []).length,
        allergyAfterTamper: (mem.profileFields ?? []).find((f) => f.label === '饮食禁忌')?.valueText ?? null,
      };
    });
    await page.screenshot({ path: path.join(screenshotsDir, '11-ui21-after-clear.png') });

    // 5. 重新打开设置 → 数据设置 → 点击「选择备份文件」 → 点击「确认恢复」
    const modalShellRestore = await openSettingsModal(page);
    await page.locator('#user-options-tab-data').click();
    await page.waitForTimeout(450);

    await modalShellRestore.getByRole('button', { name: '选择备份文件' }).click();
    const restoreConfirmBtn = page.getByRole('button', { name: '确认恢复' }).first();
    await restoreConfirmBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await restoreConfirmBtn.click();

    await page.waitForTimeout(2_000);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });
    await page.waitForTimeout(800);

    // 6. 切回 AI 助手工作台，展开侧边栏与记忆面板，核验全量恢复
    const wbRestored = await navigateToAIWorkbench();
    const sidebarAfter = wbRestored.locator('[data-testid="ai-chat-sidebar"]').first();
    if ((await sidebarAfter.getAttribute('data-open').catch(() => null)) !== 'true') {
      await wbRestored.locator('[data-testid="ai-chat-sidebar-toggle"]').first().click();
      await page.waitForTimeout(350);
    }
    const memPanelAfter = wbRestored.locator('[data-testid="ai-profile-memory-panel"]').first();
    if (!(await memPanelAfter.isVisible().catch(() => false))) {
      await wbRestored.locator('[data-testid="ai-topbar-memory-btn"]').first().click();
      await memPanelAfter.waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(500);
    }
    await page.screenshot({ path: path.join(screenshotsDir, '12-ui21-after-restore-verified.png') });

    const afterRestore = await page.evaluate(async () => {
      const mem = await window.electronAPI.aiMemoryGetSnapshot({ includeExcluded: true, limit: 200 });
      const db = await window.electronAPI.dbRead();
      return {
        profileCount: (mem.profileFields ?? []).length,
        hasAllergyProfile: (mem.profileFields ?? []).some(
          (f) => f.label === '饮食禁忌' && f.valueText === '绝不吃香菜和海鲜',
        ),
        memoryIds: (mem.memories ?? []).map((m) => m.id).sort(),
        sessionCount: (db.aiChatSessions ?? []).length,
        messageCount: (db.aiChatMessages ?? []).length,
        hasInlineEditMsg: (db.aiChatMessages ?? []).some((m) =>
          String(m.text || '').includes('v6-inline-edit-test.md'),
        ),
      };
    });

    const memoriesMatch =
      JSON.stringify(beforeBaseline.memoryIds) === JSON.stringify(afterRestore.memoryIds);
    const profilesMatch =
      beforeBaseline.profileCount === afterRestore.profileCount && afterRestore.hasAllergyProfile;
    const chatMatch =
      beforeBaseline.sessionCount === afterRestore.sessionCount
      && beforeBaseline.messageCount === afterRestore.messageCount
      && afterRestore.hasInlineEditMsg;
    const clearedVerified =
      clearedCheck.sessionsAfterClear === 0
      && clearedCheck.memoriesAfterClear === 0
      && clearedCheck.allergyAfterTamper === '【已被篡改清空】';

    const passed = Boolean(manifestSummary?.secretsExcluded === true)
      && clearedVerified
      && profilesMatch
      && memoriesMatch
      && chatMatch;

    recordScenario(
      'UI-21',
      '整库「本地备份与恢复」后 AI 画像、记忆与聊天记录完整性校验',
      passed,
      `排除密钥=${manifestSummary?.secretsExcluded}, 清除态生效=${clearedVerified}, 画像一致=${profilesMatch}(${afterRestore.profileCount}), 记忆ID全一致=${memoriesMatch}(${afterRestore.memoryIds.length}), 聊天记录恢复=${chatMatch}(sessions:${afterRestore.sessionCount}, msgs:${afterRestore.messageCount})`,
      '12-ui21-after-restore-verified.png',
      { beforeBaseline, manifestSummary, clearedCheck, afterRestore },
    );
  });
} finally {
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

const outJson = path.join(outDir, 'ui-e2e-batch4-20261216.json');
writeFileSync(outJson, JSON.stringify(summary, null, 2), 'utf8');
console.log(`[ui-e2e-b4] 完成：${summary.passedCount}/${summary.totalCount} 通过 | 真实数据零改动=${realDataUntouched} | 报告 JSON=${outJson}`);
