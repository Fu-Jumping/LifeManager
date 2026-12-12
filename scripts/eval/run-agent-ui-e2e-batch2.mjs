// LifeManager 真实桌面窗口（UI E2E 第 2 批：侧边抽屉 / 画像提案点按 / 流式中途停止 / 并发冲突防护）
// 运行前需先执行 `npx vite build`。全程使用 LM_USER_DATA_DIR 隔离目录，零接触用户真实数据。
import { createHash } from 'node:crypto';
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
const screenshotsDir = path.join(outDir, 'ui-e2e-batch2');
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
  console.error('[ui-e2e-b2] 未检测到测试 API 密钥（LM_EVAL_API_KEY / .env.eval.local）。');
  process.exit(1);
}

const tempUserDataDir = mkdtempSync(path.join(tmpdir(), 'lm-ui-e2e-b2-'));
const tempDbPath = path.join(tempUserDataDir, 'lifemanager.db');
const tempNotesDir = path.join(tempUserDataDir, 'Documents', 'LifeManager', 'Notes');

const seedSummary = await applySeedToSqliteFile(tempDbPath, tempNotesDir, {
  preserveSettings: false,
});

const consoleErrors = [];
const pageErrors = [];
const mainStderrLines = [];
const scenarios = [];

const recordScenario = (id, title, passed, details, screenshot) => {
  scenarios.push({ id, title, passed, details, screenshot });
  console.log(`[ui-e2e-b2] ${id} (${passed ? 'PASS' : 'FAIL'}): ${title} -> ${details}`);
};

const waitForAssistantTurnComplete = async (
  page,
  scopeRoot,
  targetAssistantCount,
  { prevPageErrorsLen, prevConsoleErrorsLen, timeoutMs = 75_000 } = {},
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
      return {
        hasSendBtn: Boolean(sendBtn),
        hasStopBtn: Boolean(stopBtn),
        assistantCount: msgs.length,
        lastStatus: status,
        enough: msgs.length >= expectedCount,
      };
    }, targetAssistantCount);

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

    if (elapsed > 3_500 && !everStartedBusy && snap.hasSendBtn && !snap.hasStopBtn && !snap.enough) {
      throw new Error(
        `发送后 3.5 秒未进入生成态也无助手回复 (pageErrors=${JSON.stringify(newPageErrs)}, consoleErrors=${JSON.stringify(newConsoleErrs)})`,
      );
    }

    await page.waitForTimeout(800);
  }

  throw new Error(`等待助手回复超时 (${timeoutMs}ms)`);
};

const sendChatMessage = async (page, scopeRoot, text, timeoutMs = 75_000) => {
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
  await page.waitForTimeout(1_000);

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

  await waitForAssistantTurnComplete(page, scopeRoot, beforeCount + 1, {
    prevPageErrorsLen,
    prevConsoleErrorsLen,
    timeoutMs,
  });
};

const runScenario = async (page, id, title, screenshotName, fn) => {
  try {
    await fn();
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await page.screenshot({ path: path.join(screenshotsDir, `debug-fail-${id}.png`) }).catch(() => {});
    recordScenario(id, title, false, `异常中断: ${errMsg.slice(0, 260)}`, `debug-fail-${id}.png`);
  }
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

  // 写入隔离配置与秘钥（严禁打印密钥内容）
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

  // UI-09：从「任务管理」页面点击悬浮球打开 AI 侧边抽屉、真实对话与关闭抽屉
  await runScenario(page, 'UI-09', '从「任务管理」唤起 AI 侧边抽屉、联动对话与关闭', '02-drawer-chat-reply.png', async () => {
    const taskNav = page.locator('[data-testid="sidebar-nav-2"]').first();
    await taskNav.waitFor({ state: 'visible', timeout: 25_000 });
    await taskNav.click();
    await page.waitForTimeout(800);

    const floatBtn = page.locator('[data-testid="global-ai-float-button"]').first();
    await floatBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await floatBtn.click();

    const drawerRoot = page.locator('.aiwb-workspace[data-surface-mode="drawer"]').first();
    const drawerInput = drawerRoot.getByRole('textbox', { name: 'AI 输入' }).first();
    await drawerInput.waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(600);

    const drawerTextBefore = (await page.locator('.ant-drawer').first().textContent()) ?? '';
    const hasTaskSourceLabel = drawerTextBefore.includes('任务管理');
    const welcomeLayoutMetrics = await drawerRoot.evaluate((el) => {
      const drawerRect = el.getBoundingClientRect();
      const composer = el.querySelector('.aiwb-composer');
      const sendBtn = el.querySelector('button[aria-label="发送"]');
      const cards = Array.from(el.querySelectorAll('.aiwb-startup-card'));
      const composerRect = composer?.getBoundingClientRect() ?? null;
      const sendBtnRect = sendBtn?.getBoundingClientRect() ?? null;
      const composerWithinDrawer = Boolean(
        composerRect
        && composerRect.left >= drawerRect.left - 1
        && composerRect.right <= drawerRect.right + 1,
      );
      const sendBtnWithinDrawer = Boolean(
        sendBtnRect
        && sendBtnRect.left >= drawerRect.left - 1
        && sendBtnRect.right <= drawerRect.right + 1,
      );
      const cardsWithinDrawer = cards.length === 4 && cards.every((card) => {
        const rect = card.getBoundingClientRect();
        return rect.left >= drawerRect.left - 1 && rect.right <= drawerRect.right + 1;
      });
      return {
        welcomeLayoutWithinDrawer: composerWithinDrawer && sendBtnWithinDrawer && cardsWithinDrawer,
        composerWithinDrawer,
        sendBtnWithinDrawer,
        cardsWithinDrawer,
        drawerWidth: Math.round(drawerRect.width),
        composerRight: composerRect ? Math.round(composerRect.right) : null,
        drawerRight: Math.round(drawerRect.right),
      };
    });
    await page.screenshot({ path: path.join(screenshotsDir, '01-drawer-from-taskmanager.png') });

    await sendChatMessage(page, drawerRoot, '帮我看看我现在的待办里有哪些高数相关的任务？');
    const drawerReply = await drawerRoot.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });
    await page.screenshot({ path: path.join(screenshotsDir, '02-drawer-chat-reply.png') });

    const closeBtn = page.locator('[data-testid="ai-drawer-close-button"]').first();
    await closeBtn.click();
    await page.waitForTimeout(600);
    const closedCleanly = !(await closeBtn.isVisible().catch(() => false));

    const mentionedMath = drawerReply.includes('高数错题整理') && drawerReply.includes('高数作业');
    const drawerClean = !/records\.query|参数：\s*\{|\bTier\s*[ABC0]\b/i.test(drawerReply);
    recordScenario(
      'UI-09',
      '从「任务管理」唤起 AI 侧边抽屉、联动对话与关闭',
      hasTaskSourceLabel && welcomeLayoutMetrics.welcomeLayoutWithinDrawer && mentionedMath && drawerClean && closedCleanly,
      `来源标题含任务管理=${hasTaskSourceLabel}, 欢迎页抽屉内不溢出=${welcomeLayoutMetrics.welcomeLayoutWithinDrawer} (${JSON.stringify(welcomeLayoutMetrics)}), 回复含高数任务=${mentionedMath}, 抽屉回复无技术词=${drawerClean}, 抽屉关闭后不可见=${closedCleanly}（回答摘录：${drawerReply.slice(0, 80).replace(/\s+/g, ' ')}）`,
      '02-drawer-chat-reply.png',
    );
  });

  // 切换到独立「AI 助手」全屏工作台开展 UI-10..UI-12（若 UI-09 中断抽屉仍开，先关闭防遮罩拦截）
  const leftoverCloseBtn = page.locator('[data-testid="ai-drawer-close-button"]').first();
  if (await leftoverCloseBtn.isVisible().catch(() => false)) {
    await leftoverCloseBtn.click().catch(() => {});
    await page.waitForTimeout(400);
  }
  const aiNav = page.locator('[data-testid="sidebar-nav-11"]').first();
  await aiNav.waitFor({ state: 'visible', timeout: 20_000 });
  await aiNav.click();
  const workbenchRoot = page.locator('.aiwb-workspace[data-surface-mode="workbench"]').first();
  await workbenchRoot.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(800);

  const startNewConversation = async () => {
    const sidebar = workbenchRoot.locator('[data-testid="ai-chat-sidebar"]').first();
    const isOpen = (await sidebar.getAttribute('data-open').catch(() => null)) === 'true';
    if (!isOpen) {
      await workbenchRoot.locator('[data-testid="ai-chat-sidebar-toggle"]').first().click();
      await page.waitForTimeout(350);
    }
    await workbenchRoot.locator('[data-testid="ai-chat-sidebar-new"]').first().click();
    await page.waitForFunction(
      () => {
        const wb = document.querySelector('.aiwb-workspace[data-surface-mode="workbench"]');
        return Boolean(wb) && wb.querySelectorAll('.aiwb-msg--assistant').length === 0;
      },
      { timeout: 10_000 },
    );
    await page.waitForTimeout(450);
  };

  // UI-10：AI 主动提交「画像更新建议」，在记忆中心面板分别点击「采纳」与「暂不修改（14天内不再提示）」
  await runScenario(page, 'UI-10', '右侧画像更新建议：采纳「07:30」与暂不修改「高效学习时段」', '04-profile-proposals-resolved.png', async () => {
    await sendChatMessage(
      page,
      workbenchRoot,
      '我最近作息改了，目标起床时间想改成每天 07:30，高效学习时段也想改成晚上 19:30-21:30，请你只帮我提交更新建议让我自己点按钮决定（不要直接改掉我锁定和编辑过的偏好）。',
    );

    const panel = workbenchRoot.locator('[data-testid="ai-profile-memory-panel"]').first();
    if (!(await panel.isVisible().catch(() => false))) {
      await workbenchRoot.locator('[data-testid="ai-topbar-memory-btn"]').click();
      await panel.waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(600);
    }

    const autoRefreshedProposalCount = await workbenchRoot.locator('[data-testid^="ai-profile-proposal-"]').count();
    if (autoRefreshedProposalCount < 2) {
      await panel.getByRole('button', { name: '刷新' }).click().catch(() => {});
      await page.waitForTimeout(800);
    }

    await page.screenshot({ path: path.join(screenshotsDir, '03-profile-proposals-pending.png') });

    const wakeProposal = workbenchRoot.locator('[data-field-key="wake_target"]').first();
    const peakProposal = workbenchRoot.locator('[data-field-key="study_peak"]').first();
    const wakeVisible = await wakeProposal.isVisible().catch(() => false);
    const peakVisible = await peakProposal.isVisible().catch(() => false);

    const pendingPanelText = (await panel.textContent().catch(() => '')) ?? '';
    const lastUi10ReplyText = await workbenchRoot.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });

    if (wakeVisible) {
      await wakeProposal.scrollIntoViewIfNeeded();
      await wakeProposal.getByRole('button', { name: '采纳', exact: true }).click();
      await page.waitForTimeout(900);
    }
    if (peakVisible) {
      await peakProposal.scrollIntoViewIfNeeded();
      await peakProposal.getByRole('button', { name: '暂不修改（14天内不再提示）', exact: true }).click();
      await page.waitForTimeout(900);
    }

    await page.screenshot({ path: path.join(screenshotsDir, '04-profile-proposals-resolved.png') });

    const resolvedPanelText = (await panel.textContent().catch(() => '')) ?? '';
    const combinedVisibleCopy = `${pendingPanelText}\n${resolvedPanelText}\n${lastUi10ReplyText}`;
    const noTechLeak = !/\b(?:wake_target|study_peak|rhythm|user_locked|user_edited|ai_inferred)\b|\bprop_[a-z0-9]+|\bTier\s*[ABC0]\b/i.test(combinedVisibleCopy);

    const memCheck = await page.evaluate(async () => {
      const snap = await window.electronAPI.aiMemoryGetSnapshot({ includeExcluded: true, limit: 200 });
      const wake = (snap.profileFields || []).find((f) => f.fieldKey === 'wake_target');
      const peak = (snap.profileFields || []).find((f) => f.fieldKey === 'study_peak');
      const pendingTargets = (snap.pendingProposals || []).filter((p) => p.status === 'pending').map((p) => p.fieldKey);
      return {
        wakeValue: wake?.valueText ?? null,
        peakValue: peak?.valueText ?? null,
        pendingTargets,
      };
    });

    const passed = wakeVisible
      && peakVisible
      && noTechLeak
      && String(memCheck.wakeValue || '').includes('07:30')
      && String(memCheck.peakValue || '').includes('9:00-11:00')
      && !memCheck.pendingTargets.includes('wake_target')
      && !memCheck.pendingTargets.includes('study_peak');
    recordScenario(
      'UI-10',
      '右侧画像更新建议：采纳「07:30」与暂不修改「高效学习时段」',
      passed,
      `自动刷新提案数=${autoRefreshedProposalCount}, 卡片可见=(wake:${wakeVisible}, peak:${peakVisible}), 无英文键名及内部术语泄露=${noTechLeak}, 采纳后起床=${memCheck.wakeValue}, 拒改后高峰保持=${memCheck.peakValue}, 剩余待审=${JSON.stringify(memCheck.pendingTargets)}`,
      '04-profile-proposals-resolved.png',
    );
  });

  // UI-11：流式回复中途点击红色「停止生成」按钮，无卡死且下轮正常对话
  await runScenario(page, 'UI-11', '流式回复中途点击「停止生成」按钮止流与续聊', '07-after-stop-followup-ok.png', async () => {
    await startNewConversation();

    const textbox = workbenchRoot.getByRole('textbox', { name: 'AI 输入' });
    await textbox.click();
    await textbox.fill(
      '请结合我所有的历史日记、任务、课程和本地笔记，写一份 1500 字以上非常详尽的期末总复习计划书，需要包含 4 张详细时间表、每科逐章复习要点和 2 个 Mermaid 流程图。',
    );
    await page.waitForTimeout(150);
    await workbenchRoot.getByRole('button', { name: '发送' }).first().click();

    const stopBtn = workbenchRoot.locator('[data-testid="ai-chat-stop"]').first();
    await stopBtn.waitFor({ state: 'visible', timeout: 20_000 });
    await page.waitForTimeout(1_600);
    const streamStatusDuringWait = await workbenchRoot.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });
    await page.screenshot({ path: path.join(screenshotsDir, '05-mid-stream-before-stop.png') });

    await stopBtn.click();
    await stopBtn.waitFor({ state: 'hidden', timeout: 15_000 });
    await workbenchRoot.getByRole('button', { name: '发送' }).first().waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(screenshotsDir, '06-after-stop-cancelled.png') });

    const stoppedState = await workbenchRoot.evaluate((el) => {
      const sendBtn = el.querySelector('button[aria-label="发送"]');
      return {
        sendEnabled: Boolean(sendBtn && !sendBtn.disabled),
        stopGone: !el.querySelector('[data-testid="ai-chat-stop"]'),
      };
    });

    await sendChatMessage(page, workbenchRoot, '刚才中断了，现在帮我查一下今天周五有哪两门课？');
    const followupReply = await workbenchRoot.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });
    await page.screenshot({ path: path.join(screenshotsDir, '07-after-stop-followup-ok.png') });

    const followupOk = followupReply.includes('高等数学') && followupReply.includes('数据结构');
    const streamAndFollowupClean = !/output-formatting-aesthetics|context\.get_daily_snapshot|参数：\s*\{/i.test(
      `${streamStatusDuringWait}\n${followupReply}`,
    );
    recordScenario(
      'UI-11',
      '流式回复中途点击「停止生成」按钮止流与续聊',
      stoppedState.sendEnabled && stoppedState.stopGone && followupOk && streamAndFollowupClean,
      `停止后发送钮恢复=${stoppedState.sendEnabled}, 停止钮消失=${stoppedState.stopGone}, 续聊查出两门课=${followupOk}, 无技能/工具英文泄露=${streamAndFollowupClean}（回答摘录：${followupReply.slice(0, 75).replace(/\s+/g, ' ')}）`,
      '07-after-stop-followup-ok.png',
    );
  });

  // UI-12：Tier B 审批卡等待期间模拟外部并发修改同一条任务，点击确认触发防覆盖冲突告警并刷新恢复
  await runScenario(page, 'UI-12', '并发修改触发待确认卡防覆盖冲突告警与刷新恢复', '09-occ-conflict-refreshed.png', async () => {
    await startNewConversation();
    await sendChatMessage(page, workbenchRoot, '请把「提交实验室报销单」那条待办删掉。');

    const card = workbenchRoot.locator('[data-testid^="ai-agent-pending-approval-"]').first();
    await card.waitFor({ state: 'visible', timeout: 15_000 });

    // 模拟用户从「任务管理」页面同期修改同一条待办（改标题并更新时间戳）
    await page.evaluate(async () => {
      const db = await window.electronAPI.dbRead();
      const nextTasks = (db.tasks || []).map((t) =>
        String(t.title || '').includes('报销单')
          ? {
              ...t,
              title: '提交实验室报销单（已核对发票）',
              updatedAt: '2026-12-12T10:30:00.000Z',
            }
          : t,
      );
      await window.electronAPI.dbUpdate('tasks', nextTasks);
    });
    await page.waitForTimeout(300);

    await card.getByRole('button', { name: '确认执行' }).click();
    const conflictBanner = workbenchRoot.locator('[data-testid^="ai-agent-conflict-"]').first();
    await conflictBanner.waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(screenshotsDir, '08-occ-conflict-alert.png') });

    const conflictText = (await conflictBanner.textContent()) ?? '';
    const aliveAfterConflict = await page.evaluate(async () => {
      const db = await window.electronAPI.dbRead();
      return (db.tasks || []).some(
        (t) => !t.deletedAt && String(t.title || '').includes('已核对发票'),
      );
    });

    await conflictBanner.getByRole('button', { name: '刷新最新数据' }).click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(screenshotsDir, '09-occ-conflict-refreshed.png') });

    const afterRefreshSnap = await workbenchRoot.evaluate(async (el) => {
      const db = await window.electronAPI.dbRead();
      return {
        remainingCards: el.querySelectorAll('[data-testid^="ai-agent-pending-approval-"]').length,
        remainingConflicts: el.querySelectorAll('[data-testid^="ai-agent-conflict-"]').length,
        taskIntact: (db.tasks || []).some(
          (t) => !t.deletedAt && String(t.title || '').includes('已核对发票'),
        ),
      };
    });

    const conflictClean = conflictText.includes('刷新最新数据')
      && !/version_mismatch|tasks:|task-overdue-1|\bOCC\b|数据版本冲突/i.test(conflictText);
    const passed = conflictText.trim().length > 0
      && conflictClean
      && aliveAfterConflict
      && afterRefreshSnap.taskIntact
      && afterRefreshSnap.remainingConflicts === 0;
    recordScenario(
      'UI-12',
      '并发修改触发待确认卡防覆盖冲突告警与刷新恢复',
      passed,
      `弹出大白话冲突告警=${conflictText.slice(0, 60).replace(/\s+/g, ' ')}, 无英文技术泄露=${conflictClean}, 拦截误删=${aliveAfterConflict}, 刷新后残留卡片=${afterRefreshSnap.remainingCards}, 残留告警=${afterRefreshSnap.remainingConflicts}, 任务完好=${afterRefreshSnap.taskIntact}`,
      '09-occ-conflict-refreshed.png',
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

const outJson = path.join(outDir, 'ui-e2e-batch2-20261212.json');
writeFileSync(outJson, JSON.stringify(summary, null, 2), 'utf8');
console.log(`[ui-e2e-b2] 完成：${summary.passedCount}/${summary.totalCount} 通过 | 真实数据零改动=${realDataUntouched} | 报告 JSON=${outJson}`);
