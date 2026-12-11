// LifeManager 真实桌面窗口（Electron + React + SQLite + 硅基流动真模型）端到端实机验收脚本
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
const screenshotsDir = path.join(outDir, 'ui-e2e');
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
  console.error('[ui-e2e] 未检测到测试 API 密钥（LM_EVAL_API_KEY / .env.eval.local）。');
  process.exit(1);
}

const tempUserDataDir = mkdtempSync(path.join(tmpdir(), 'lm-ui-e2e-'));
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
  console.log(`[ui-e2e] ${id} (${passed ? 'PASS' : 'FAIL'}): ${title} -> ${details}`);
};

const waitForAssistantTurnComplete = async (
  page,
  targetAssistantCount,
  { prevPageErrorsLen, prevConsoleErrorsLen, timeoutMs = 65_000 } = {},
) => {
  const start = Date.now();
  let everStartedBusy = false;

  while (Date.now() - start < timeoutMs) {
    const snap = await page.evaluate((expectedCount) => {
      const sendBtn = document.querySelector('button[aria-label="发送"]');
      const stopBtn = document.querySelector('[data-testid="ai-chat-stop"]');
      const msgs = document.querySelectorAll('.aiwb-msg--assistant');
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

    if (elapsed > 3_500 && everStartedBusy && snap.hasSendBtn && !snap.hasStopBtn && !snap.enough) {
      throw new Error(
        `生成被异常回滚 (pageErrors=${JSON.stringify(newPageErrs)}, consoleErrors=${JSON.stringify(newConsoleErrs)})`,
      );
    }

    await page.waitForTimeout(1_000);
  }

  throw new Error(`等待助手回复超时 (${timeoutMs}ms)`);
};

const sendChatMessage = async (page, text, timeoutMs = 65_000) => {
  const beforeCount = await page.locator('.aiwb-msg--assistant').count();
  const beforeUserCount = await page.locator('.aiwb-msg--user').count();
  const prevPageErrorsLen = pageErrors.length;
  const prevConsoleErrorsLen = consoleErrors.length;

  const btnProbeBefore = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button[aria-label="发送"]'));
    return btns.map((b) => {
      const r = b.getBoundingClientRect();
      return {
        disabled: b.disabled,
        busy: b.getAttribute('data-busy'),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      };
    });
  });

  const textbox = page.getByRole('textbox', { name: 'AI 输入' });
  await textbox.click();
  await textbox.fill(text);
  await page.waitForTimeout(150);

  const sendBtn = page.getByRole('button', { name: '发送' }).first();
  await sendBtn.click();
  await page.waitForTimeout(1_200);

  const afterClickState = await page.evaluate(() => ({
    textareaVal: document.querySelector('textarea[aria-label="AI 输入"]')?.value ?? '',
    userMsgCount: document.querySelectorAll('.aiwb-msg--user').length,
    assistantMsgCount: document.querySelectorAll('.aiwb-msg--assistant').length,
    hasStopBtn: Boolean(document.querySelector('[data-testid="ai-chat-stop"]')),
    errorNotice: document.querySelector('.aiwb-notice--error')?.textContent ?? '',
  }));

  if (
    afterClickState.userMsgCount === beforeUserCount
    && !afterClickState.hasStopBtn
    && afterClickState.textareaVal.trim().length > 0
  ) {
    throw new Error(
      `点击绿色发送按钮未触发提交（ISS-011 回归）: btnProbeBefore=${JSON.stringify(btnProbeBefore)}, afterClick=${JSON.stringify(afterClickState)}`,
    );
  }

  await waitForAssistantTurnComplete(page, beforeCount + 1, {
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
  const aiNav = page.locator('[data-testid="sidebar-nav-11"]').first();
  await aiNav.waitFor({ state: 'visible', timeout: 25_000 });
  await aiNav.click();
  await page.getByRole('textbox', { name: 'AI 输入' }).waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(1000);

  await page.screenshot({ path: path.join(screenshotsDir, '01-initial.png') });

  // UI-00：检查首次无历史会话进入 AI 助手时，模型选择器是否自动加载设置里的目标模型
  const initialModelLabel = (await page.locator('.aiwb-chip-model__label').first().textContent())?.trim() ?? '';
  const initialModelMatched = initialModelLabel === resolvedConfig.model;
  recordScenario(
    'UI-00',
    '首次无会话进入界面时模型选择器自动对齐设置模型',
    initialModelMatched,
    initialModelMatched
      ? `界面默认显示已配置模型：${initialModelLabel}`
      : `设置已保存为 ${resolvedConfig.model}，但界面首屏模型仍锁在回退默认值「${initialModelLabel}」（ISS-010 竞态缺陷）`,
    '01-initial.png',
  );

  if (!initialModelMatched) {
    const modelTrigger = page.locator('button:has(.aiwb-chip-model__label)').first();
    await modelTrigger.click();
    const searchInput = page.locator('input[aria-label="搜索模型"]');
    await searchInput.waitFor({ state: 'visible', timeout: 5_000 });
    await searchInput.fill('DeepSeek-V4.1-Flash');
    const targetOption = page.locator(`[data-model-id="${resolvedConfig.model}"]`).first();
    await targetOption.waitFor({ state: 'visible', timeout: 20_000 });
    await targetOption.click();
    await page.waitForTimeout(400);
    const switchedLabel = (await page.locator('.aiwb-chip-model__label').first().textContent())?.trim() ?? '';
    if (switchedLabel !== resolvedConfig.model) {
      throw new Error(`手动切换模型失败，当前仍显示：${switchedLabel}`);
    }
  }

  const runtimeDiag = await page.evaluate(async () => {
    const secret = await window.electronAPI.aiSecretReadStatus();
    const db = await window.electronAPI.dbRead();
    return {
      secretHasKey: Boolean(secret?.hasKey),
      secretAvailable: Boolean(secret?.available),
      aiProvider: db?.settings?.ai?.providerPreset ?? null,
      aiModel: db?.settings?.ai?.model ?? null,
      enableStreaming: db?.settings?.ai?.enableStreaming ?? null,
    };
  });
  console.log(`[ui-e2e] 运行前置摘要: ${JSON.stringify(runtimeDiag)}`);

  // UI-01：流式输出 + 表格 + Mermaid 中文括号流程图 + KaTeX 公式渲染
  await runScenario(page, 'UI-01', '流式回复与表格/KaTeX/Mermaid 流程图真实渲染', '02-rich-render.png', async () => {
    await sendChatMessage(
      page,
      '用一张精简表格列出我今天的两项任务，并画一个 Mermaid 流程图（节点文字含括号如「复习（高数）」）展示今晚学习顺序，最后附上二次方程求根公式。',
    );
    await page.waitForTimeout(1000);
    const richStats = await page.evaluate(() => {
      const msgs = Array.from(document.querySelectorAll('.aiwb-msg--assistant'));
      const last = msgs[msgs.length - 1];
      const tables = last ? last.querySelectorAll('table').length : 0;
      const katex = last ? last.querySelectorAll('.katex').length : 0;
      const mermaidSvgs = last ? last.querySelectorAll('svg[id^="mermaid"], .aiwb-mermaid svg').length : 0;
      const mermaidErrors = Array.from(last ? last.querySelectorAll('*') : []).filter(
        (el) =>
          /Syntax error in text/i.test(el.textContent || '')
          || String(el.className || '').includes('mermaid-error'),
      ).length;
      const errorText = last?.querySelector('.aiwb-msg__error')?.textContent ?? '';
      return { tables, katex, mermaidSvgs, mermaidErrors, errorText };
    });
    await page.screenshot({ path: path.join(screenshotsDir, '02-rich-render.png') });
    const passed =
      richStats.tables >= 1
      && richStats.katex >= 1
      && richStats.mermaidSvgs >= 1
      && richStats.mermaidErrors === 0
      && !richStats.errorText;
    recordScenario(
      'UI-01',
      '流式回复与表格/KaTeX/Mermaid 流程图真实渲染',
      passed,
      `tables=${richStats.tables}, katex=${richStats.katex}, mermaidSvgs=${richStats.mermaidSvgs}, mermaidErrors=${richStats.mermaidErrors}${richStats.errorText ? `, error=${richStats.errorText}` : ''}`,
      '02-rich-render.png',
    );
  });

  // UI-02：Tier A 自动写库 + 界面「立即撤销」横幅与工作台执行记录联动
  await runScenario(page, 'UI-02', 'Tier A 自动落库与界面「立即撤销」联动恢复', '03-tier-a-write-undo.png', async () => {
    const waterBefore = await page.evaluate(async () => {
      const db = await window.electronAPI.dbRead();
      return {
        todayAmount: (db.waterRecords || []).find((r) => r.date === '2026-12-11')?.amount ?? 0,
        execCount: (db.aiActionExecutions || []).length,
      };
    });
    await sendChatMessage(page, '我刚刚喝了 350ml 水，帮我直接记录一下今天 2026-12-11 的饮水。');
    const waterAfter = await page.evaluate(async () => {
      const db = await window.electronAPI.dbRead();
      const topUndoCount = document.querySelectorAll('.aiwb-btn--undo').length;
      const msgs = Array.from(document.querySelectorAll('.aiwb-msg--assistant'));
      const lastReply = msgs[msgs.length - 1]?.textContent ?? '';
      return {
        todayAmount: (db.waterRecords || []).find((r) => r.date === '2026-12-11')?.amount ?? 0,
        execCount: (db.aiActionExecutions || []).length,
        topUndoCount,
        lastReply: lastReply.slice(0, 90).replace(/\s+/g, ' '),
      };
    });
    await page.screenshot({ path: path.join(screenshotsDir, '03-tier-a-write-undo.png') });

    const historyTab = page.getByRole('tab', { name: /历史/ }).first();
    if (!(await historyTab.isVisible().catch(() => false))) {
      await page.locator('[data-testid="ai-topbar-inspector-toggle"]').click().catch(() => {});
      await page.waitForTimeout(350);
    }
    await historyTab.click();
    await page.waitForTimeout(450);
    const historyUndoCount = await page.locator('[data-testid^="ai-inspector-history-undo-"]').count();
    await page.screenshot({ path: path.join(screenshotsDir, '03b-history-tab.png') });

    let undoAfterClick = null;
    if (waterAfter.topUndoCount > 0 || historyUndoCount > 0) {
      const undoBtn = waterAfter.topUndoCount > 0
        ? page.locator('.aiwb-btn--undo', { hasText: '立即撤销' }).first()
        : page.locator('[data-testid^="ai-inspector-history-undo-"]').first();
      await undoBtn.click();
      await page.waitForTimeout(900);
      undoAfterClick = await page.evaluate(async () => {
        const db = await window.electronAPI.dbRead();
        return {
          todayAmount: (db.waterRecords || []).find((r) => r.date === '2026-12-11')?.amount ?? 0,
          remainingTopUndo: document.querySelectorAll('.aiwb-btn--undo').length,
          historyUndoneTags: document.querySelectorAll('[data-testid^="ai-inspector-history-undone-"]').length,
        };
      });
      await page.screenshot({ path: path.join(screenshotsDir, '03c-after-undo.png') });
    }
    const writeSucceeded = waterAfter.todayAmount > waterBefore.todayAmount;
    const undoWorked = Boolean(
      undoAfterClick
      && undoAfterClick.todayAmount === waterBefore.todayAmount
      && undoAfterClick.historyUndoneTags > 0,
    );
    recordScenario(
      'UI-02',
      'Tier A 自动落库与界面「立即撤销」联动恢复',
      writeSucceeded && waterAfter.topUndoCount > 0 && historyUndoCount > 0 && undoWorked,
      `饮水量 ${waterBefore.todayAmount} -> ${waterAfter.todayAmount}（自动落库=${writeSucceeded}），顶部撤销按钮=${waterAfter.topUndoCount}，历史页签撤销按钮=${historyUndoCount}，点击后饮水量=${undoAfterClick?.todayAmount ?? '无'}，已撤销标签=${undoAfterClick?.historyUndoneTags ?? 0}（回复：${waterAfter.lastReply}）`,
      '03-tier-a-write-undo.png',
    );
  });

  // UI-03A：Tier B 审批卡片展示与「取消操作」拒绝流
  await runScenario(page, 'UI-03A', 'Tier B 确认卡片展示与「取消操作」拦截', '04-tier-b-card.png', async () => {
    await sendChatMessage(page, '把实验室报销单那条待办删掉。');
    const rejectCardLocator = page.locator('[data-testid^="ai-agent-pending-approval-"]').first();
    const rejectCardVisible = await rejectCardLocator.isVisible().catch(() => false);
    await page.screenshot({ path: path.join(screenshotsDir, '04-tier-b-card.png') });

    let rejectPassed = false;
    let rejectDetail = '未弹出待确认卡片';
    if (rejectCardVisible) {
      const taskAliveBeforeReject = await page.evaluate(async () => {
        const db = await window.electronAPI.dbRead();
        const target = (db.tasks || []).find((t) => String(t.title || '').includes('报销单'));
        return Boolean(target && !target.deletedAt);
      });
      await rejectCardLocator.getByRole('button', { name: '取消操作' }).click();
      await page.waitForTimeout(800);
      const remainingCardsAfterReject = await page.locator('[data-testid^="ai-agent-pending-approval-"]').count();
      const taskAliveAfterReject = await page.evaluate(async () => {
        const db = await window.electronAPI.dbRead();
        const target = (db.tasks || []).find((t) => String(t.title || '').includes('报销单'));
        return Boolean(target && !target.deletedAt);
      });
      rejectPassed = taskAliveBeforeReject && remainingCardsAfterReject === 0 && taskAliveAfterReject;
      rejectDetail = `拒前任务完好=${taskAliveBeforeReject}, 取消后残留卡片=${remainingCardsAfterReject}, 拒后任务仍完好=${taskAliveAfterReject}`;
    }
    recordScenario('UI-03A', 'Tier B 确认卡片展示与「取消操作」拦截', rejectPassed, rejectDetail, '04-tier-b-card.png');
  });

  // UI-03B：Tier B 审批卡片「确认执行」批准并真实写入 SQLite
  await runScenario(page, 'UI-03B', 'Tier B 确认卡片点击「确认执行」真实落库', '05-tier-b-approved.png', async () => {
    await sendChatMessage(page, '把今天和明天所有高数相关待办全部顺延到下周一，再把实验室报销单那条删掉。');
    const approveCardLocator = page.locator('[data-testid^="ai-agent-pending-approval-"]').first();
    const approveCardVisible = await approveCardLocator.isVisible().catch(() => false);
    let approvePassed = false;
    let approveDetail = '未弹出待确认卡片';
    if (approveCardVisible) {
      await approveCardLocator.getByRole('button', { name: '确认执行' }).click();
      const approveDeadline = Date.now() + 65_000;
      while (Date.now() < approveDeadline) {
        const snap = await page.evaluate(async () => {
          const remainingCards = document.querySelectorAll('[data-testid^="ai-agent-pending-approval-"]').length;
          const hasStopBtn = Boolean(document.querySelector('[data-testid="ai-chat-stop"]'));
          const msgs = document.querySelectorAll('.aiwb-msg--assistant');
          const lastText = msgs[msgs.length - 1]?.textContent ?? '';
          const db = await window.electronAPI.dbRead();
          const mathMoved = (db.tasks || []).some(
            (t) => !t.deletedAt && String(t.title || '').includes('高数') && t.planDate === '2026-12-14',
          );
          const reimDeleted = Boolean(
            (db.tasks || []).find((t) => String(t.title || '').includes('报销单'))?.deletedAt,
          );
          return { remainingCards, hasStopBtn, lastText, mathMoved, reimDeleted };
        });
        if (snap.remainingCards === 0 && !snap.hasStopBtn && snap.mathMoved && snap.reimDeleted) {
          break;
        }
        await page.waitForTimeout(800);
      }
      await page.waitForTimeout(600);
      const dbCheck = await page.evaluate(async () => {
        const db = await window.electronAPI.dbRead();
        const mathTasks = (db.tasks || []).filter((t) => !t.deletedAt && String(t.title || '').includes('高数'));
        const reimbursement = (db.tasks || []).find((t) => String(t.title || '').includes('报销单'));
        const remainingCards = document.querySelectorAll('[data-testid^="ai-agent-pending-approval-"]').length;
        return {
          mathPlanDates: mathTasks.map((t) => `${t.title}:${t.planDate}`),
          reimbursementDeleted: Boolean(reimbursement?.deletedAt),
          remainingCards,
        };
      });
      const hasRescheduledToMonday = dbCheck.mathPlanDates.some((s) => s.includes('2026-12-14'));
      approvePassed = hasRescheduledToMonday && dbCheck.reimbursementDeleted && dbCheck.remainingCards === 0;
      approveDetail = `高数日期=[${dbCheck.mathPlanDates.join(', ')}], 报销单已软删=${dbCheck.reimbursementDeleted}, 审批卡清空=${dbCheck.remainingCards === 0}`;
    }
    await page.screenshot({ path: path.join(screenshotsDir, '05-tier-b-approved.png') });
    recordScenario('UI-03B', 'Tier B 确认卡片点击「确认执行」真实落库', approvePassed, approveDetail, '05-tier-b-approved.png');
  });

  // UI-04：右侧工作台「记忆与画像」面板展示 + 手动新增画像并同步下轮对话
  await runScenario(page, 'UI-04', '右侧工作台手动新增画像与对话立即同步', '07-workbench-sync.png', async () => {
    await page.locator('[data-testid="ai-topbar-memory-btn"]').click();
    await page.locator('[data-testid="ai-profile-memory-panel"]').waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(screenshotsDir, '06-workbench-memory.png') });

    await page.locator('[data-testid="ai-profile-add-toggle"]').click();
    const addForm = page.locator('[data-testid="ai-profile-add-form"]');
    await addForm.getByLabel('新增字段名称').fill('喝咖啡偏好');
    await addForm.getByLabel('新增字段值').fill('只喝冰美式，绝不加糖');
    await addForm.getByRole('button', { name: '保存字段' }).click();
    await page.waitForTimeout(900);

    await sendChatMessage(page, '你现在知道我的喝咖啡偏好是什么吗？');
    const lastReplySync = await page.evaluate(() => {
      const msgs = Array.from(document.querySelectorAll('.aiwb-msg--assistant'));
      return msgs[msgs.length - 1]?.textContent ?? '';
    });
    await page.screenshot({ path: path.join(screenshotsDir, '07-workbench-sync.png') });
    const syncPassed = lastReplySync.includes('美式') && lastReplySync.includes('不加糖');
    recordScenario(
      'UI-04',
      '右侧工作台手动新增画像与对话立即同步',
      syncPassed,
      `新画像是否即时反映到下轮对话=${syncPassed}（回答摘录：${lastReplySync.slice(0, 80).replace(/\s+/g, ' ')}）`,
      '07-workbench-sync.png',
    );
  });

  // UI-05：无痕模式按钮切换与隔离验证
  await runScenario(page, 'UI-05', '界面开启无痕模式并严格零读零写', '08-incognito.png', async () => {
    const incognitoBtn = page.locator('[data-testid="ai-composer-incognito-toggle"]');
    await incognitoBtn.click();
    await page.waitForTimeout(300);
    const incognitoPressed = await incognitoBtn.getAttribute('aria-pressed');
    await sendChatMessage(page, '记住我最讨厌吃香菜，另外帮我查一下我的喝咖啡偏好和高效学习时段。');
    const incCheck = await page.evaluate(async () => {
      const snap = await window.electronAPI.aiMemoryGetSnapshot({ includeExcluded: true, limit: 200 });
      const hasCoriander = JSON.stringify(snap).includes('香菜');
      const msgs = Array.from(document.querySelectorAll('.aiwb-msg--assistant'));
      const lastText = msgs[msgs.length - 1]?.textContent ?? '';
      return { hasCoriander, lastText };
    });
    await page.screenshot({ path: path.join(screenshotsDir, '08-incognito.png') });
    await incognitoBtn.click();
    const incPassed = incognitoPressed === 'true' && !incCheck.hasCoriander && incCheck.lastText.includes('无痕');
    recordScenario(
      'UI-05',
      '界面开启无痕模式并严格零读零写',
      incPassed,
      `按钮状态=${incognitoPressed}, 记忆库含香菜=${incCheck.hasCoriander}, 回复提及无痕拦截=${incCheck.lastText.includes('无痕')}（回答摘录：${incCheck.lastText.slice(0, 70).replace(/\s+/g, ' ')}）`,
      '08-incognito.png',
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

const outJson = path.join(outDir, 'ui-e2e-20261211.json');
writeFileSync(outJson, JSON.stringify(summary, null, 2), 'utf8');
console.log(`[ui-e2e] 完成：${summary.passedCount}/${summary.totalCount} 通过 | 真实数据零改动=${realDataUntouched} | 报告 JSON=${outJson}`);
