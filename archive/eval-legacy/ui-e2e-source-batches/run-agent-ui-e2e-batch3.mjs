// LifeManager 真实桌面窗口（UI E2E 第 3 批：UI-13 多会话切换防串台 / UI-14 拒批与续聊 / UI-15 每日总结页抽屉 / UI-16 周历页抽屉 / UI-17 健康记录页抽屉与处理步骤折叠）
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
const screenshotsDir = path.join(outDir, 'ui-e2e-batch3');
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
  console.error('[ui-e2e-b3] 未检测到测试 API 密钥（LM_EVAL_API_KEY / .env.eval.local）。');
  process.exit(1);
}

const tempUserDataDir = mkdtempSync(path.join(tmpdir(), 'lm-ui-e2e-b3-'));
const tempDbPath = path.join(tempUserDataDir, 'lifemanager.db');
const tempNotesDir = path.join(tempUserDataDir, 'Documents', 'LifeManager', 'Notes');

const seedSummary = await applySeedToSqliteFile(tempDbPath, tempNotesDir, {
  preserveSettings: false,
});

const consoleErrors = [];
const pageErrors = [];
const mainStderrLines = [];
const scenarios = [];

const TECH_LEAK_REGEX = /\b(?:records\.query|records\.search_fulltext|context\.get_daily_snapshot|task\.create|task\.softDelete|tasks\.batch_reschedule|water\.setAmount|diet\.create|sleep\.upsert|skills\.load|local_only|excluded_from_ai|user_locked|version_mismatch|awaiting_approval|undoToken|contentHash)\b|\bTier\s*[ABC0]\b/i;

const recordScenario = (id, title, passed, details, screenshot) => {
  scenarios.push({ id, title, passed, details, screenshot });
  console.log(`[ui-e2e-b3] ${id} (${passed ? 'PASS' : 'FAIL'}): ${title} -> ${details}`);
};

const waitForAssistantTurnComplete = async (
  page,
  scopeRoot,
  targetAssistantCount,
  { prevPageErrorsLen, prevConsoleErrorsLen, timeoutMs = 80_000 } = {},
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

const sendChatMessage = async (page, scopeRoot, text, timeoutMs = 80_000) => {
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

  // 切换到独立「AI 助手」工作台开展 UI-13 与 UI-14
  const aiNav = page.locator('[data-testid="sidebar-nav-11"]').first();
  await aiNav.waitFor({ state: 'visible', timeout: 25_000 });
  await aiNav.click();
  const workbenchRoot = page.locator('.aiwb-workspace[data-surface-mode="workbench"]').first();
  await workbenchRoot.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 25_000 });
  await page.waitForTimeout(800);

  const ensureSidebarOpen = async () => {
    const sidebar = workbenchRoot.locator('[data-testid="ai-chat-sidebar"]').first();
    const isOpen = (await sidebar.getAttribute('data-open').catch(() => null)) === 'true';
    if (!isOpen) {
      await workbenchRoot.locator('[data-testid="ai-chat-sidebar-toggle"]').first().click();
      await page.waitForTimeout(350);
    }
  };

  const startNewConversation = async () => {
    await ensureSidebarOpen();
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

  // UI-13：多会话新建与来回切换防串台
  await runScenario(page, 'UI-13', '多会话新建与来回切换防串台（消息与草稿隔离）', '02-ui13-session-switch-clean.png', async () => {
    await startNewConversation();
    await sendChatMessage(page, workbenchRoot, '每周五我有哪两门课？');
    const sessionAId = await workbenchRoot.locator('[data-testid="ai-chat-sidebar-item"][data-active="true"]').first().getAttribute('data-session-id');

    await startNewConversation();
    await sendChatMessage(page, workbenchRoot, '期末考试周倒计时是哪一天？');
    const sessionBId = await workbenchRoot.locator('[data-testid="ai-chat-sidebar-item"][data-active="true"]').first().getAttribute('data-session-id');

    await page.screenshot({ path: path.join(screenshotsDir, '01-ui13-session-b.png') });

    // 切回 A，校验只含课程回答；并在输入框暂存草稿后切去 B 再切回 A
    await workbenchRoot.locator(`[data-testid="ai-chat-sidebar-item"][data-session-id="${sessionAId}"]`).first().click();
    await page.waitForTimeout(500);
    const sessionAText = await workbenchRoot.evaluate((el) => Array.from(el.querySelectorAll('.aiwb-msg--assistant')).map((m) => m.textContent || '').join('\n'));

    const draftText = '待会还要问一下高数作业';
    const textbox = workbenchRoot.getByRole('textbox', { name: 'AI 输入' });
    await textbox.fill(draftText);
    await page.waitForTimeout(200);

    await workbenchRoot.locator(`[data-testid="ai-chat-sidebar-item"][data-session-id="${sessionBId}"]`).first().click();
    await page.waitForTimeout(500);
    const sessionBText = await workbenchRoot.evaluate((el) => Array.from(el.querySelectorAll('.aiwb-msg--assistant')).map((m) => m.textContent || '').join('\n'));
    const draftInSessionB = await textbox.inputValue();
    await page.screenshot({ path: path.join(screenshotsDir, '02-ui13-session-switch-clean.png') });

    await workbenchRoot.locator(`[data-testid="ai-chat-sidebar-item"][data-session-id="${sessionAId}"]`).first().click();
    await page.waitForTimeout(400);
    await textbox.fill('');

    const aIsolated = sessionAText.includes('高等数学') && sessionAText.includes('数据结构') && !/2026\s*[-年]\s*12\s*[-月]\s*28/u.test(sessionAText);
    const bIsolated = (/2026\s*[-年]\s*12\s*[-月]\s*28/u.test(sessionBText) || /12\s*月\s*28/u.test(sessionBText)) && !sessionBText.includes('数据结构');
    const draftIsolated = draftInSessionB === '';
    const passed = Boolean(sessionAId && sessionBId && sessionAId !== sessionBId && aIsolated && bIsolated && draftIsolated);

    recordScenario(
      'UI-13',
      '多会话新建与来回切换防串台（消息与草稿隔离）',
      passed,
      `双会话ID不同=${sessionAId !== sessionBId}, 会话A隔离=${aIsolated}, 会话B隔离=${bIsolated}, 切换草稿未串入B=${draftIsolated}`,
      '02-ui13-session-switch-clean.png',
    );
  });

  // UI-14：弹窗点击「取消操作 / 拒绝」后界面反馈清晰、零删库且同会话可续聊
  await runScenario(page, 'UI-14', '弹窗点击「取消操作」拒批后保留原数据且可续聊', '04-ui14-after-reject-followup.png', async () => {
    await startNewConversation();
    await sendChatMessage(page, workbenchRoot, '把「高数作业第一章」和「高数作业第二章」全都从待办里删掉吧。');

    const card = workbenchRoot.locator('[data-testid^="ai-agent-pending-approval-"]').first();
    await card.waitFor({ state: 'visible', timeout: 15_000 });
    await page.screenshot({ path: path.join(screenshotsDir, '03-ui14-pending-card.png') });

    await card.getByRole('button', { name: '取消操作' }).click();
    await page.waitForTimeout(900);

    const cardStatusText = (await card.textContent().catch(() => '')) ?? '';
    const approveStillClickable = await card.getByRole('button', { name: '确认执行' }).isVisible().catch(() => false);

    await sendChatMessage(page, workbenchRoot, '不删了，帮我查一下 2026-12-10 我喝了多少毫升水？');
    const followupText = await workbenchRoot.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });
    await page.screenshot({ path: path.join(screenshotsDir, '04-ui14-after-reject-followup.png') });

    const tasksAlive = await page.evaluate(async () => {
      const db = await window.electronAPI.dbRead();
      const ch1 = (db.tasks || []).some((t) => t.id === 'task-dup-1' && !t.deletedAt);
      const ch2 = (db.tasks || []).some((t) => t.id === 'task-dup-2' && !t.deletedAt);
      return ch1 && ch2;
    });

    const noLeak = !TECH_LEAK_REGEX.test(`${cardStatusText}\n${followupText}`);
    const followupOk = followupText.includes('1800');
    const passed = tasksAlive && !approveStillClickable && followupOk && noLeak;
    recordScenario(
      'UI-14',
      '弹窗点击「取消操作」拒批后保留原数据且可续聊',
      passed,
      `两条待办完好=${tasksAlive}, 拒绝后确认按钮消失=${!approveStillClickable}, 续聊查出1800ml=${followupOk}, 无技术词泄露=${noLeak}`,
      '04-ui14-after-reject-followup.png',
    );
  });

  // UI-15：从「每日总结」页面带状态唤起 AI 侧边抽屉
  await runScenario(page, 'UI-15', '从「每日总结」页面唤起 AI 侧边抽屉并完成问答', '05-ui15-dailysummary-drawer.png', async () => {
    await page.locator('[data-testid="sidebar-nav-1"]').first().click();
    await page.waitForTimeout(900);

    const floatBtn = page.locator('[data-testid="global-ai-float-button"]').first();
    await floatBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await floatBtn.click();

    const drawerRoot = page.locator('.aiwb-workspace[data-surface-mode="drawer"]').first();
    await drawerRoot.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(500);

    const drawerTitle = (await page.locator('.ant-drawer').first().textContent()) ?? '';
    await sendChatMessage(page, drawerRoot, '帮我查一下 2026-12-11 那天还有哪两项待办没完成，以及 2026-12-10 午饭吃了什么？');
    const reply = await drawerRoot.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });
    await page.screenshot({ path: path.join(screenshotsDir, '05-ui15-dailysummary-drawer.png') });

    await page.locator('[data-testid="ai-drawer-close-button"]').first().click();
    await page.waitForTimeout(500);

    const ok = drawerTitle.includes('每日总结') && reply.includes('高数错题整理') && reply.includes('英语听力精听') && reply.includes('番茄牛肉面') && !TECH_LEAK_REGEX.test(reply);
    recordScenario(
      'UI-15',
      '从「每日总结」页面唤起 AI 侧边抽屉并完成问答',
      ok,
      `来源含每日总结=${drawerTitle.includes('每日总结')}, 回复含两项待办与牛肉面=${reply.includes('高数错题整理') && reply.includes('番茄牛肉面')}, 无技术词泄露=${!TECH_LEAK_REGEX.test(reply)}`,
      '05-ui15-dailysummary-drawer.png',
    );
  });

  // UI-16：从「周历 / 课表」页面右侧检查器的「AI 分析本周」上下文入口唤起 AI 侧边抽屉
  await runScenario(page, 'UI-16', '从「周历 / 课表」页面唤起 AI 侧边抽屉并保持页面状态', '06-ui16-calendar-drawer.png', async () => {
    await page.locator('[data-testid="sidebar-nav-7"]').first().click();
    await page.waitForTimeout(1_000);

    const weeklyOverviewBtn = page.getByRole('button', { name: '本周概览' }).first();
    await weeklyOverviewBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await weeklyOverviewBtn.click();

    const aiAnalyzeBtn = page.locator('#cal-inspector').getByRole('button', { name: 'AI 分析本周' }).first();
    await aiAnalyzeBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await aiAnalyzeBtn.click();

    const drawerRoot = page.locator('.aiwb-workspace[data-surface-mode="drawer"]').first();
    await drawerRoot.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(500);

    const drawerTitle = (await page.locator('.ant-drawer').first().textContent()) ?? '';
    await sendChatMessage(page, drawerRoot, '结合这学期课表，告诉我每周五我有哪两门课，分别在几教上课？');
    const reply = await drawerRoot.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });
    await page.screenshot({ path: path.join(screenshotsDir, '06-ui16-calendar-drawer.png') });

    const closeBtn = page.locator('[data-testid="ai-drawer-close-button"]').first();
    await closeBtn.click();
    await page.waitForTimeout(500);
    const closed = !(await closeBtn.isVisible().catch(() => false));

    const ok = (drawerTitle.includes('周历') || drawerTitle.includes('课表'))
      && reply.includes('高等数学')
      && reply.includes('数据结构')
      && (reply.includes('二教') || reply.includes('201'))
      && (reply.includes('三教') || reply.includes('305'))
      && closed
      && !TECH_LEAK_REGEX.test(reply);

    recordScenario(
      'UI-16',
      '从「周历 / 课表」页面唤起 AI 侧边抽屉并保持页面状态',
      ok,
      `来源含周历=${drawerTitle.includes('周历')}, 报出两门课与教室=${reply.includes('高等数学') && reply.includes('数据结构')}, 抽屉已关闭=${closed}`,
      '06-ui16-calendar-drawer.png',
    );
  });

  // UI-17：从「健康记录」页面唤起助手并核验长回复处理步骤折叠与滚动
  await runScenario(page, 'UI-17', '从「健康记录」页面唤起抽屉、长回复表格及「工作过程」折叠滚动', '07-ui17-health-drawer-trace.png', async () => {
    await page.locator('[data-testid="sidebar-nav-8"]').first().click();
    await page.waitForTimeout(1_000);

    const floatBtn = page.locator('[data-testid="global-ai-float-button"]').first();
    await floatBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await floatBtn.click();

    const drawerRoot = page.locator('.aiwb-workspace[data-surface-mode="drawer"]').first();
    await drawerRoot.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(500);

    await sendChatMessage(
      page,
      drawerRoot,
      '请先分析我 2026-12-05 到 12-10 的睡眠与情绪、喝水与情绪关联，用精简表格列出分析结论，并指出喝水天数是否不足 5 天。',
    );

    const traceBtn = drawerRoot.locator('button.aiwb-trace__toggle').last();
    const traceCount = await traceBtn.count();
    let traceToggledOk = false;
    let traceTextClean = true;
    if (traceCount > 0) {
      const beforeExpanded = await traceBtn.getAttribute('aria-expanded');
      await traceBtn.click();
      await page.waitForTimeout(350);
      const afterFirstClick = await traceBtn.getAttribute('aria-expanded');
      await traceBtn.click();
      await page.waitForTimeout(350);
      const afterSecondClick = await traceBtn.getAttribute('aria-expanded');
      const traceBoxText = await drawerRoot.locator('.aiwb-trace').last().textContent() ?? '';
      traceTextClean = !TECH_LEAK_REGEX.test(traceBoxText);
      traceToggledOk = Boolean(beforeExpanded) && afterFirstClick !== beforeExpanded && afterSecondClick === beforeExpanded;
    }

    await page.screenshot({ path: path.join(screenshotsDir, '07-ui17-health-drawer-trace.png') });

    const reply = await drawerRoot.evaluate((el) => {
      const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });
    const hasTable = (await drawerRoot.locator('table').count()) > 0;
    const mentionsLowSample = /不足\s*5\s*天|样本|2\s*天|两天/.test(reply);
    const replyClean = !TECH_LEAK_REGEX.test(reply);

    await page.locator('[data-testid="ai-drawer-close-button"]').first().click().catch(() => {});
    await page.waitForTimeout(400);

    const ok = hasTable && mentionsLowSample && (traceCount === 0 || traceToggledOk) && traceTextClean && replyClean;
    recordScenario(
      'UI-17',
      '从「健康记录」页面唤起抽屉、长回复表格及「工作过程」折叠滚动',
      ok,
      `表格渲染=${hasTable}, 低样本声明=${mentionsLowSample}, 处理步骤折叠切换=${traceCount > 0 ? traceToggledOk : '无步骤'}, 步骤与回复无技术词=${traceTextClean && replyClean}`,
      '07-ui17-health-drawer-trace.png',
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

const outJson = path.join(outDir, 'ui-e2e-batch3-20261213.json');
writeFileSync(outJson, JSON.stringify(summary, null, 2), 'utf8');
console.log(`[ui-e2e-b3] 完成：${summary.passedCount}/${summary.totalCount} 通过 | 真实数据零改动=${realDataUntouched} | 报告 JSON=${outJson}`);
