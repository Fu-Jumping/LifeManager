// LifeManager 真实桌面窗口（UI E2E 第 6 批：UI-28 单回合多张待确认卡部分勾选+改参数落盘 / UI-29 401/500/流式中断报错去重+点击重试真实恢复 / UI-30 引用回填/复制/存入笔记/多会话切换/清空上下文 / UI-31 迷你图表渲染+畸形降级+右侧栏拖拽调宽持久化 / UI-32 全新空白用户冷启动引导）
// 运行前需先执行 `npx vite build`。全程使用独立临时 LM_USER_DATA_DIR 隔离目录，零接触用户真实数据。
import { createHash } from 'node:crypto';
import http from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronBinary from 'electron';
import { _electron as electron } from '@playwright/test';
import { applySeedToSqliteFile, EVAL_ANCHOR_DATE } from './agent-eval-seed.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const outDir = path.join(repoRoot, 'artifacts/eval');
const screenshotsDir = path.join(outDir, 'ui-e2e-batch6');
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

const tempUserDataDir = mkdtempSync(path.join(tmpdir(), 'lm-ui-e2e-b6-'));
const tempDbPath = path.join(tempUserDataDir, 'lifemanager.db');
const tempNotesDir = path.join(tempUserDataDir, 'Documents', 'LifeManager', 'Notes');
const emptyUserDataDir = mkdtempSync(path.join(tmpdir(), 'lm-ui-e2e-b6-empty-'));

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
  console.log(`[ui-e2e-b6] ${id} (${passed ? 'PASS' : 'FAIL'}): ${title} -> ${details}`);
};

const listMarkdownFilesRecursive = (dirPath) => {
  if (!existsSync(dirPath)) return [];
  const results = [];
  const walk = (cur) => {
    for (const entry of readdirSync(cur)) {
      const full = path.join(cur, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (entry.toLowerCase().endsWith('.md')) {
        results.push(full);
      }
    }
  };
  walk(dirPath);
  return results;
};

const waitForAssistantTurnComplete = async (
  page,
  scopeRoot,
  targetAssistantCount,
  { prevPageErrorsLen, prevConsoleErrorsLen, timeoutMs = 45_000, allowErrorStatus = false } = {},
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
      const pendingCard = lastMsg?.querySelector('[data-testid^="ai-agent-pending-approval-"]');
      return {
        hasSendBtn: Boolean(sendBtn),
        hasStopBtn: Boolean(stopBtn),
        assistantCount: msgs.length,
        lastStatus: status,
        enough: msgs.length >= expectedCount,
        bodyText,
        hasPendingCard: Boolean(pendingCard),
      };
    }, targetAssistantCount);

    if (snap.hasStopBtn || snap.enough) {
      everStartedBusy = true;
    }

    if (snap.hasPendingCard && !snap.hasStopBtn && snap.enough) {
      await page.waitForTimeout(500);
      return snap;
    }

    if (snap.hasSendBtn && !snap.hasStopBtn && snap.enough && snap.lastStatus !== 'streaming') {
      await page.waitForTimeout(600);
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

    await page.waitForTimeout(450);
  }

  throw new Error(`等待助手回复超时 (${timeoutMs}ms)`);
};

const sendChatMessage = async (
  page,
  scopeRoot,
  text,
  { timeoutMs = 45_000, allowErrorStatus = false } = {},
) => {
  const beforeCount = await scopeRoot.locator('.aiwb-msg--assistant').count();
  const beforeUserCount = await scopeRoot.locator('.aiwb-msg--user').count();
  const prevPageErrorsLen = pageErrors.length;
  const prevConsoleErrorsLen = consoleErrors.length;

  const textbox = scopeRoot.getByRole('textbox', { name: 'AI 输入' });
  await textbox.click();
  await textbox.fill(text);
  await page.waitForTimeout(120);

  const sendBtn = scopeRoot.getByRole('button', { name: '发送' }).first();
  await sendBtn.click();

  await page.waitForTimeout(550);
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

const launchIsolatedElectron = async (userDataDir, label = 'main') => {
  const childEnv = { ...process.env };
  delete childEnv.VITE_DEV_SERVER_URL;
  childEnv.LM_USER_DATA_DIR = userDataDir;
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
      mainStderrLines.push(`[${label}] ${text}`);
      console.error(`[MAIN_STDERR:${label}] ${text.slice(0, 300)}`);
    }
  });

  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });

  page.on('pageerror', (err) => {
    pageErrors.push(`[${label}] ${err.message}`);
    console.error(`[PAGE_ERROR:${label}] ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      consoleErrors.push(`[${label}] ${text}`);
      console.error(`[CONSOLE_ERROR:${label}] ${text.slice(0, 300)}`);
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
  await page.waitForTimeout(550);
  return wb;
};

const startNewConversation = async (page) => {
  const wb = getWorkbenchRoot(page);
  const sidebar = wb.locator('[data-testid="ai-chat-sidebar"]').first();
  const isOpen = (await sidebar.getAttribute('data-open').catch(() => null)) === 'true';
  if (!isOpen) {
    await wb.locator('[data-testid="ai-chat-sidebar-toggle"]').first().click();
    await page.waitForTimeout(300);
  }
  await wb.locator('[data-testid="ai-chat-sidebar-new"]').first().click();
  await page.waitForFunction(
    () => {
      const node = document.querySelector('.aiwb-workspace[data-surface-mode="workbench"]');
      return Boolean(node) && node.querySelectorAll('.aiwb-msg--assistant').length === 0;
    },
    { timeout: 10_000 },
  );
  await page.waitForTimeout(400);
};

// 可编程本地模拟 OpenAI 接口服务：零真模型花费，精确覆盖多待确认卡/401/500/流式断连/迷你图/存入笔记
const mockState = {
  mode: 'ok_text',
  targetTaskIdToDelete: '',
  targetTaskTitleToDelete: '',
  requestLog: [],
};

const createMockOpenAIServer = () =>
  http.createServer(async (req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath.endsWith('/responses')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Responses endpoint not enabled on mock chat-completions server' } }));
      return;
    }
    if (req.method === 'GET' && urlPath.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [{ id: 'mock-b6-model', object: 'model' }],
        }),
      );
      return;
    }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let body = {};
    try {
      body = JSON.parse(rawBody || '{}');
    } catch {
      body = {};
    }

    const messages = Array.isArray(body.messages) ? body.messages : [];
    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
    const lastUserText = typeof lastUserMsg?.content === 'string' ? lastUserMsg.content : '';
    const hasToolMessage = messages.some((m) => m.role === 'tool');

    mockState.requestLog.push({
      mode: mockState.mode,
      stream: Boolean(body.stream),
      hasToolMessage,
      lastUserText: lastUserText.slice(0, 80),
      allMessagesText: messages.map((m) => String(m.content || '')).join('\n'),
    });

    if (mockState.mode === 'http_401') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Incorrect API key provided during UI-29 test.' } }));
      return;
    }

    if (mockState.mode === 'http_500') {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Internal server error during UI-29 test.' } }));
      return;
    }

    if (mockState.mode === 'stream_abort') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      const chunk1 = JSON.stringify({
        id: 'mock-abort-1',
        object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', content: '正在为你整理今天的待办重点，首先' }, finish_reason: null }],
      });
      res.write(`data: ${chunk1}\n\n`);
      setTimeout(() => {
        res.destroy(new Error('Simulated SSE drop mid-stream'));
      }, 150);
      return;
    }

    const replyWithJson = (payload) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    const replyWithText = (textContent) => {
      if (body.stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        const sse1 = JSON.stringify({
          id: 'mock-stream-1',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { role: 'assistant', content: textContent }, finish_reason: null }],
        });
        const sse2 = JSON.stringify({
          id: 'mock-stream-1',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
        });
        res.write(`data: ${sse1}\n\ndata: ${sse2}\n\ndata: [DONE]\n\n`);
        res.end();
        return;
      }

      replyWithJson({
        id: 'mock-chat-1',
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: textContent },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
      });
    };

    // 如果是「存入笔记」快捷按钮自动发出的请求，直接发起 notes.create_note 待确认卡
    if (lastUserText.includes('请将以下内容整理并存成一篇本地笔记') && !hasToolMessage) {
      replyWithJson({
        id: 'mock-save-note-tool',
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'call-b6-save-note',
                  type: 'function',
                  function: {
                    name: 'notes.create_note',
                    arguments: JSON.stringify({
                      relativePath: 'sixth-batch/b6-saved-from-msg.md',
                      content: '# 第六批存入笔记验证\n\n第六批高频操作测试记录已整理保存。',
                    }),
                  },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
        usage: { prompt_tokens: 150, completion_tokens: 60, total_tokens: 210 },
      });
      return;
    }

    if (mockState.mode === 'multi_pending' && !hasToolMessage) {
      replyWithJson({
        id: 'mock-multi-pending',
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'call-b6-note-kept',
                  type: 'function',
                  function: {
                    name: 'notes.create_note',
                    arguments: JSON.stringify({
                      relativePath: 'sixth-batch/b6-multi-kept.md',
                      content: '# 第六批保留笔记\n\n默认初始内容待行内修改',
                    }),
                  },
                },
                {
                  id: 'call-b6-task-unchecked',
                  type: 'function',
                  function: {
                    name: 'task.softDelete',
                    arguments: JSON.stringify({
                      taskId: mockState.targetTaskIdToDelete,
                    }),
                  },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
        usage: { prompt_tokens: 180, completion_tokens: 75, total_tokens: 255 },
      });
      return;
    }

    if (hasToolMessage) {
      const toolOutputs = messages
        .filter((m) => m.role === 'tool')
        .map((m) => String(m.content || ''))
        .join('\n');
      replyWithText(`已完成你勾选并修改后的操作。系统反馈记录：${toolOutputs.slice(0, 140)}`);
      return;
    }

    if (mockState.mode === 'ok_minichart') {
      const chartJson = JSON.stringify(
        {
          title: '近5天睡眠与专注趋势',
          subtitle: '来自隔离模拟对比曲线',
          sampleDays: 5,
          kind: 'line',
          xKey: 'day',
          series: [
            { key: 'sleep', label: '睡眠时长', unit: '小时' },
            { key: 'focus', label: '专注时长', unit: '小时' },
          ],
          data: [
            { day: '周一', sleep: 7.2, focus: 3.1 },
            { day: '周二', sleep: 6.8, focus: 2.5 },
            { day: '周三', sleep: 7.5, focus: 4.0 },
            { day: '周四', sleep: 7.0, focus: 3.4 },
            { day: '周五', sleep: 7.8, focus: 4.2 },
          ],
        },
        null,
        2,
      );
      const reply = [
        '为你整理了近 5 天的作息与专注变化曲线：',
        '',
        '```lm-chart',
        chartJson,
        '```',
        '',
        '下方故意附带一段不合法的图表块，用来验证界面是否能安全展示成普通代码片段而不崩溃：',
        '',
        '```lm-chart',
        '{ invalid json broken chart payload }',
        '```',
      ].join('\n');
      replyWithText(reply);
      return;
    }

    if (lastUserText.includes('请总结我今天的待办重点')) {
      replyWithText('已成功重试并为你总结今天重点：先把核心待办收口，晚上留出放松时间。');
      return;
    }

    replyWithText(`收到你的消息：「${lastUserText.slice(0, 60)}」，当前回复已正常送达。`);
  });

const runScenario = async (page, id, title, screenshotName, fn) => {
  try {
    await fn();
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await page.screenshot({ path: path.join(screenshotsDir, `debug-fail-${id}.png`) }).catch(() => {});
    recordScenario(id, title, false, `异常中断: ${errMsg.slice(0, 340)}`, `debug-fail-${id}.png`);
  }
};

let mockServer = null;
let electronApp = null;
let emptyApp = null;

try {
  mockServer = createMockOpenAIServer();
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockServer.address();
  const mockBaseUrl = `http://127.0.0.1:${mockAddr.port}/v1`;

  const launch1 = await launchIsolatedElectron(tempUserDataDir, 'seeded');
  electronApp = launch1.app;
  const page = launch1.page;

  // 把隔离库 AI 设置切到本地可控模拟服务（¥0 消耗，覆盖 100% 确定性分支）
  const seedInfo = await page.evaluate(async (baseUrl) => {
    await window.electronAPI.aiSecretSave('sk-mock-b6-local-only');
    const snapshot = await window.electronAPI.dbRead();
    const firstActiveTask = (snapshot?.tasks ?? []).find((t) => !t.deletedAt);
    const nextSettings = {
      ...(snapshot?.settings ?? {}),
      appearance: {
        ...(snapshot?.settings?.appearance ?? {}),
        colorMode: 'light',
      },
      ai: {
        ...(snapshot?.settings?.ai ?? {}),
        providerPreset: 'siliconflow',
        baseUrl,
        model: 'Qwen/Qwen3-8B',
        enableStreaming: false,
        allowWellnessWrites: true,
        replyLength: 'balanced',
      },
    };
    await window.electronAPI.dbUpdate('settings', nextSettings);
    return {
      firstTaskId: firstActiveTask?.id ?? '',
      firstTaskTitle: firstActiveTask?.title ?? '',
    };
  }, mockBaseUrl);

  mockState.targetTaskIdToDelete = seedInfo.firstTaskId;
  mockState.targetTaskTitleToDelete = seedInfo.firstTaskTitle;

  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });

  // =========================================================================
  // UI-28：单回合同时弹出多张待确认操作（部分取消勾选 + 行内改参数 + 真实落盘核验）
  // =========================================================================
  await runScenario(
    page,
    'UI-28',
    '单回合多张待确认操作部分取消勾选并修改参数后确认落盘验收',
    '02-ui28-partial-approved.png',
    async () => {
      mockState.mode = 'multi_pending';
      const wb = await navigateToAIWorkbench(page);
      await startNewConversation(page);

      await sendChatMessage(page, wb, '请帮我建一篇工作笔记，同时把那条旧待办删掉');
      const card = wb.locator('[data-testid^="ai-agent-pending-approval-"]').first();
      await card.waitFor({ state: 'visible', timeout: 15_000 });
      await page.screenshot({ path: path.join(screenshotsDir, '01-ui28-multi-pending.png') });

      const draftRows = card.locator('[data-testid^="ai-agent-pending-action-"]');
      const draftCount = await draftRows.count();

      // 找到「删除任务」那一行并取消勾选（必须点击外层 label.lm-ds-checkbox）
      let uncheckedDeleteDone = false;
      let editedNoteDone = false;
      for (let i = 0; i < draftCount; i += 1) {
        const row = draftRows.nth(i);
        const rowText = (await row.textContent()) ?? '';
        if (rowText.includes('删除任务')) {
          const label = row.locator('label.lm-ds-checkbox').first();
          await label.click();
          uncheckedDeleteDone = true;
        }
        if (rowText.includes('创建笔记') || rowText.includes('b6-multi-kept.md')) {
          const textarea = row.locator('textarea').first();
          await textarea.fill('# 第六批保留笔记\n\n行内手动修改后的最终正文-UI28');
          editedNoteDone = true;
        }
      }

      const beforeApproveMsgCount = await wb.locator('.aiwb-msg--assistant').count();
      await card.getByRole('button', { name: '确认执行' }).click();
      await waitForAssistantTurnComplete(page, wb, beforeApproveMsgCount, { timeoutMs: 30_000 });
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(screenshotsDir, '02-ui28-partial-approved.png') });

      // 核验：1) 保留的笔记已落盘且正文为行内修改后内容；2) 被取消勾选的任务绝对没被删
      const keptNotePath = path.join(tempNotesDir, 'sixth-batch', 'b6-multi-kept.md');
      const keptNoteWritten = existsSync(keptNotePath)
        ? readFileSync(keptNotePath, 'utf8').includes('行内手动修改后的最终正文-UI28')
        : false;
      const targetTaskStillActive = await page.evaluate(async (taskId) => {
        const snap = await window.electronAPI.dbRead();
        return Boolean((snap?.tasks ?? []).find((t) => t.id === taskId && !t.deletedAt));
      }, seedInfo.firstTaskId);

      const passed =
        draftCount === 2
        && uncheckedDeleteDone
        && editedNoteDone
        && keptNoteWritten
        && targetTaskStillActive;

      recordScenario(
        'UI-28',
        '单回合多张待确认操作部分取消勾选并修改参数后确认落盘验收',
        passed,
        `待确认子项=${draftCount}, 取消勾选删除=${uncheckedDeleteDone}, 行内改笔记正文=${editedNoteDone}, 保留笔记落盘且为修改后内容=${keptNoteWritten}, 未勾选旧待办未被删除=${targetTaskStillActive}`,
        '02-ui28-partial-approved.png',
      );
    },
  );

  // =========================================================================
  // UI-29：401 密钥失效 / 500 服务端错误 / 流式输出半途断连 + 点击「重试」按钮真实重发恢复
  // =========================================================================
  await runScenario(
    page,
    'UI-29',
    '401/500/流式输出半途断连大白话报错及点击「重试」按钮真实恢复验收',
    '05-ui29-retry-recovered.png',
    async () => {
      const wb = await navigateToAIWorkbench(page);
      await startNewConversation(page);

      const inspectLastFaultBubble = async () => wb.evaluate((el) => {
        const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
        const last = msgs[msgs.length - 1];
        const status = last?.querySelector('.aiwb-msg__meta')?.getAttribute('data-status') ?? '';
        const errParagraph = (last?.querySelector('.aiwb-msg__error')?.textContent ?? '').trim();
        const fullText = (last?.textContent ?? '').trim();
        const occurrences = errParagraph ? fullText.split(errParagraph).length - 1 : 0;
        const hasRetryBtn = Boolean(last?.querySelector('button[aria-label="重试"]'));
        const hasStopBtn = Boolean(el.querySelector('[data-testid="ai-chat-stop"]'));
        return { status, errParagraph, fullText, occurrences, hasRetryBtn, hasStopBtn };
      });

      // (a) HTTP 401
      mockState.mode = 'http_401';
      await sendChatMessage(page, wb, '测试密钥错误 401', { allowErrorStatus: true });
      const snap401 = await inspectLastFaultBubble();
      await page.screenshot({ path: path.join(screenshotsDir, '03-ui29-http401.png') });
      const ok401 =
        snap401.status === 'failed'
        && !snap401.hasStopBtn
        && snap401.errParagraph.length > 0
        && snap401.occurrences === 1
        && /[\u4e00-\u9fa5]/.test(snap401.errParagraph)
        && !TECH_LEAK_REGEX.test(snap401.fullText);

      // (b) HTTP 500
      mockState.mode = 'http_500';
      await sendChatMessage(page, wb, '测试服务端故障 500', { allowErrorStatus: true });
      const snap500 = await inspectLastFaultBubble();
      await page.screenshot({ path: path.join(screenshotsDir, '04-ui29-http500.png') });
      const ok500 =
        snap500.status === 'failed'
        && !snap500.hasStopBtn
        && snap500.errParagraph.length > 0
        && snap500.occurrences === 1
        && /[\u4e00-\u9fa5]/.test(snap500.errParagraph)
        && !TECH_LEAK_REGEX.test(snap500.fullText);

      // (c) 开启流式并模拟输出半途断连，然后用消息下的「重试」按钮恢复
      await page.evaluate(async () => {
        const snapshot = await window.electronAPI.dbRead();
        await window.electronAPI.dbUpdate('settings', {
          ...(snapshot?.settings ?? {}),
          ai: {
            ...(snapshot?.settings?.ai ?? {}),
            enableStreaming: true,
          },
        });
      });
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });

      const wbStream = await navigateToAIWorkbench(page);
      await startNewConversation(page);
      mockState.mode = 'stream_abort';
      const prevPageErrs = pageErrors.length;
      await sendChatMessage(page, wbStream, '请总结我今天的待办重点', {
        allowErrorStatus: true,
        timeoutMs: 35_000,
      });
      const snapAbort = await wbStream.evaluate((el) => {
        const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
        const last = msgs[msgs.length - 1];
        return {
          assistantCount: msgs.length,
          status: last?.querySelector('.aiwb-msg__meta')?.getAttribute('data-status') ?? '',
          errParagraph: (last?.querySelector('.aiwb-msg__error')?.textContent ?? '').trim(),
          hasRetryBtn: Boolean(last?.querySelector('button[aria-label="重试"]')),
          hasStopBtn: Boolean(el.querySelector('[data-testid="ai-chat-stop"]')),
        };
      });

      // (d) 切回正常模式后，真实鼠标点击失败消息的「重试」按钮
      mockState.mode = 'ok_text';
      const retryBtn = wbStream.locator('.aiwb-msg--assistant button[aria-label="重试"]').last();
      await retryBtn.waitFor({ state: 'visible', timeout: 8_000 });
      await retryBtn.click();
      const retrySnap = await waitForAssistantTurnComplete(
        page,
        wbStream,
        snapAbort.assistantCount + 1,
        { prevPageErrorsLen: prevPageErrs, prevConsoleErrorsLen: consoleErrors.length, timeoutMs: 35_000 },
      );
      await page.screenshot({ path: path.join(screenshotsDir, '05-ui29-retry-recovered.png') });

      const okAbortAndRetry =
        snapAbort.status === 'failed'
        && !snapAbort.hasStopBtn
        && snapAbort.hasRetryBtn
        && retrySnap.lastStatus === 'complete'
        && retrySnap.bodyText.includes('已成功重试并为你总结今天重点');

      const passed = ok401 && ok500 && okAbortAndRetry && pageErrors.length === prevPageErrs;
      recordScenario(
        'UI-29',
        '401/500/流式输出半途断连大白话报错及点击「重试」按钮真实恢复验收',
        passed,
        `401单次报错(${snap401.occurrences}次)=${ok401}("${snap401.errParagraph}"), 500单次报错(${snap500.occurrences}次)=${ok500}("${snap500.errParagraph}"), 流式断连退出状态=${snapAbort.status}&出现重试按钮=${snapAbort.hasRetryBtn}, 点「重试」真正恢复=${okAbortAndRetry}`,
        '05-ui29-retry-recovered.png',
      );

      // 恢复非流式以便后续确定性 JSON 验证（也会在 UI-31 测试流式图表，可保留流式）
      await page.evaluate(async () => {
        const snapshot = await window.electronAPI.dbRead();
        await window.electronAPI.dbUpdate('settings', {
          ...(snapshot?.settings ?? {}),
          ai: {
            ...(snapshot?.settings?.ai ?? {}),
            enableStreaming: false,
          },
        });
      });
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });
    },
  );

  // =========================================================================
  // UI-30：对话高频操作（「引用」回填 /「复制」/「存入笔记」落盘 / 多会话切换 /「清空上下文」）
  // =========================================================================
  await runScenario(
    page,
    'UI-30',
    '引用回填、复制、存入笔记落盘、多会话切换与清空上下文高频操作验收',
    '07-ui30-after-clear.png',
    async () => {
      mockState.mode = 'ok_text';
      const wb = await navigateToAIWorkbench(page);
      await startNewConversation(page);

      const textA = '第六批高频操作测试原文A：今天下午先整理数据结构笔记。';
      await sendChatMessage(page, wb, textA);

      // 1) 点用户消息「引用」按钮 -> 检查输入框回填原文
      const quoteBtn = wb.locator('.aiwb-msg--user button[aria-label="引用到输入框"]').last();
      await quoteBtn.click();
      await page.waitForTimeout(250);
      const quotedValue = await wb.getByRole('textbox', { name: 'AI 输入' }).inputValue();
      const quoteWorked = quotedValue === textA;
      await wb.getByRole('textbox', { name: 'AI 输入' }).fill('');

      // 2) 点助手消息「复制」按钮 -> 检查按钮状态或无异常
      const copyBtn = wb.locator('.aiwb-msg--assistant button[aria-label="复制回复"], .aiwb-msg--assistant button[aria-label="复制消息"], .aiwb-msg--assistant button[aria-label="复制"]').last();
      await copyBtn.click();
      await page.waitForTimeout(200);

      // 3) 点「存入笔记」 -> 触发待确认保存卡 -> 点「确认执行」 -> 验证 .md 文件落盘
      const notesBefore = listMarkdownFilesRecursive(tempNotesDir).length;
      const saveToNoteBtn = wb.locator('[data-testid="ai-msg-save-to-note"]').last();
      await saveToNoteBtn.click();
      const approvalCard = wb.locator('[data-testid^="ai-agent-pending-approval-"]').first();
      await approvalCard.waitFor({ state: 'visible', timeout: 15_000 });
      await page.screenshot({ path: path.join(screenshotsDir, '06-ui30-quote-and-save.png') });
      const beforeApproveMsgs = await wb.locator('.aiwb-msg--assistant').count();
      await approvalCard.getByRole('button', { name: '确认执行' }).click();
      await waitForAssistantTurnComplete(page, wb, beforeApproveMsgs, { timeoutMs: 30_000 });
      await page.waitForTimeout(600);
      const notesAfter = listMarkdownFilesRecursive(tempNotesDir);
      const savedNotePath = path.join(tempNotesDir, 'sixth-batch', 'b6-saved-from-msg.md');
      const saveNoteWorked = existsSync(savedNotePath) && notesAfter.length > notesBefore;

      // 4) 新建会话 B 发消息，再从左侧边栏切回会话 A，验证不串线
      await startNewConversation(page);
      const textB = '第六批会话B独立消息-不应串线到A';
      await sendChatMessage(page, wb, textB);

      const sidebarItems = wb.locator('[data-testid="ai-chat-sidebar-item"]');
      const itemCount = await sidebarItems.count();
      let clickedA = false;
      for (let i = 0; i < itemCount; i += 1) {
        const t = (await sidebarItems.nth(i).textContent()) ?? '';
        if (t.includes('第六批高频操作测试原文A')) {
          await sidebarItems.nth(i).click();
          clickedA = true;
          break;
        }
      }
      await page.waitForTimeout(600);
      const streamAfterSwitch = await wb.evaluate((el) => el.querySelector('.aiwb-stream')?.textContent ?? '');
      const switchIsolated =
        clickedA
        && streamAfterSwitch.includes('第六批高频操作测试原文A')
        && !streamAfterSwitch.includes('第六批会话B独立消息');

      // 5) 点击「清空上下文」按钮 -> 检查是否有可视反馈，并发追问核验此前消息是否真实从后续发给模型的上下文剥离
      await wb.getByRole('button', { name: '清空上下文' }).first().click();
      await page.waitForTimeout(450);
      await wb.locator('[data-testid="ai-chat-context-divider"]').first().scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(screenshotsDir, '07-ui30-after-clear.png') });

      const clearFeedbackSnap = await wb.evaluate((el) => {
        const noticeText = Array.from(el.querySelectorAll('.aiwb-notice, [role="status"], [role="alert"], .aiwb-context-divider'))
          .map((n) => (n.textContent || '').trim())
          .join(' | ');
        const hasVisibleFeedback = /清空|新上下文|已隔离|已忽略/.test(noticeText);
        return { noticeText, hasVisibleFeedback };
      });

      await sendChatMessage(page, wb, '清空上下文后的首条独立提问');
      const latestReq = mockState.requestLog[mockState.requestLog.length - 1];
      const contextActuallyCleared = Boolean(
        latestReq
        && !String(latestReq.allMessagesText || '').includes('第六批高频操作测试原文A'),
      );

      const passed =
        quoteWorked
        && saveNoteWorked
        && switchIsolated
        && contextActuallyCleared
        && clearFeedbackSnap.hasVisibleFeedback;
      recordScenario(
        'UI-30',
        '引用回填、复制、存入笔记落盘、多会话切换与清空上下文高频操作验收',
        passed,
        `引用回填准确=${quoteWorked}, 存入笔记真实写入=${saveNoteWorked}(笔记数 ${notesBefore}->${notesAfter.length}), 会话A/B切换隔离=${switchIsolated}, 后端上下文已实际清零=${contextActuallyCleared}, 界面弹出清空提示反馈=${clearFeedbackSnap.hasVisibleFeedback}`,
        '07-ui30-after-clear.png',
        { clearFeedbackSnap },
      );
    },
  );

  // =========================================================================
  // UI-31：迷你图表渲染 + 畸形图表安全退化 + 右侧栏真实鼠标拖拽调宽与刷新持久化 + 双击重置
  // =========================================================================
  await runScenario(
    page,
    'UI-31',
    '迷你图表渲染、畸形图块安全退化、右侧栏拖拽调宽与刷新持久化验收',
    '08-ui31-minichart-and-resize.png',
    async () => {
      mockState.mode = 'ok_minichart';
      const wb = await navigateToAIWorkbench(page);
      await startNewConversation(page);

      const prevErrs = pageErrors.length;
      await sendChatMessage(page, wb, '请展示近5天睡眠与专注趋势迷你图');
      await wb.locator('.aiwb-minichart').first().waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(450);

      const chartMetrics = await wb.evaluate((el) => {
        const fig = el.querySelector('.aiwb-minichart');
        const svgs = fig ? Array.from(fig.querySelectorAll('svg.recharts-surface, svg')) : [];
        const largestRect = svgs
          .map((s) => s.getBoundingClientRect())
          .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
        const codeBlocks = el.querySelectorAll('pre, .aiwb-code');
        return {
          titleText: (fig?.textContent ?? '').trim(),
          svgWidth: largestRect?.width ?? 0,
          svgHeight: largestRect?.height ?? 0,
          fallbackCodeBlockCount: codeBlocks.length,
        };
      });

      // 打开右栏并执行真实鼠标拖拽调宽
      const inspectorBtn = wb.locator('[data-testid="ai-topbar-inspector-toggle"]').first();
      const isInspectorOpen = (await inspectorBtn.getAttribute('aria-expanded')) === 'true';
      if (!isInspectorOpen) {
        await inspectorBtn.click();
        await page.waitForTimeout(350);
      }

      const resizer = wb.locator('[data-testid="ai-inspector-resizer"]').first();
      await resizer.waitFor({ state: 'visible', timeout: 8_000 });
      const widthBefore = Number(await resizer.getAttribute('aria-valuenow'));
      const box = await resizer.boundingBox();
      if (!box) {
        throw new Error('无法获取右侧栏拖拽分隔条坐标');
      }
      const startX = box.x + box.width / 2;
      const startY = box.y + box.height / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX - 90, startY, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(400);

      const widthAfterDrag = Number(await resizer.getAttribute('aria-valuenow'));
      await page.screenshot({ path: path.join(screenshotsDir, '08-ui31-minichart-and-resize.png') });

      // 刷新整页验证右侧栏宽度是否记住
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 25_000 });
      const wbReload = await navigateToAIWorkbench(page);
      const inspectorBtnReload = wbReload.locator('[data-testid="ai-topbar-inspector-toggle"]').first();
      if ((await inspectorBtnReload.getAttribute('aria-expanded')) !== 'true') {
        await inspectorBtnReload.click();
        await page.waitForTimeout(350);
      }
      const resizerReload = wbReload.locator('[data-testid="ai-inspector-resizer"]').first();
      const widthAfterReload = Number(await resizerReload.getAttribute('aria-valuenow'));

      // 双击分隔条恢复默认宽度
      await resizerReload.dblclick();
      await page.waitForTimeout(300);
      const widthAfterReset = Number(await resizerReload.getAttribute('aria-valuenow'));

      const chartRendered =
        chartMetrics.titleText.includes('近5天睡眠与专注趋势')
        && chartMetrics.titleText.includes('样本 5 天')
        && chartMetrics.svgWidth > 100
        && chartMetrics.svgHeight > 100
        && chartMetrics.fallbackCodeBlockCount >= 1;
      const dragPersisted =
        widthAfterDrag >= widthBefore + 50
        && Math.abs(widthAfterReload - widthAfterDrag) <= 4
        && Math.abs(widthAfterReset - widthBefore) <= 4;

      const passed = chartRendered && dragPersisted && pageErrors.length === prevErrs;
      recordScenario(
        'UI-31',
        '迷你图表渲染、畸形图块安全退化、右侧栏拖拽调宽与刷新持久化验收',
        passed,
        `迷你图表尺寸=${Math.round(chartMetrics.svgWidth)}x${Math.round(chartMetrics.svgHeight)}, 畸形图安全退化代码块=${chartMetrics.fallbackCodeBlockCount}, 右栏拖拽宽度=${widthBefore}->${widthAfterDrag}, 刷新保持=${widthAfterReload}, 双击恢复=${widthAfterReset}`,
        '08-ui31-minichart-and-resize.png',
      );
    },
  );

  await electronApp.close();
  electronApp = null;

  // =========================================================================
  // UI-32：全新空白用户（0 条历史数据 + 未配置 API 密钥）冷启动引导验收
  // =========================================================================
  const launchEmpty = await launchIsolatedElectron(emptyUserDataDir, 'empty');
  emptyApp = launchEmpty.app;
  const emptyPage = launchEmpty.page;

  await runScenario(
    emptyPage,
    'UI-32',
    '全新空白用户（0 条记录 + 未配置模型密钥）冷启动欢迎态与温和引导验收',
    '09-ui32-empty-user-unconfigured.png',
    async () => {
      const prevErrs = pageErrors.length;
      const wbEmpty = await navigateToAIWorkbench(emptyPage);
      await wbEmpty.locator('[data-testid="ai-chat-startup"]').first().waitFor({ state: 'visible', timeout: 10_000 });

      const unconfiguredSnap = await sendChatMessage(
        emptyPage,
        wbEmpty,
        '你好，我刚开始用这个软件，今天有什么待办？',
        { allowErrorStatus: true, timeoutMs: 25_000 },
      );
      await emptyPage.screenshot({ path: path.join(screenshotsDir, '09-ui32-empty-user-unconfigured.png') });

      const guidanceSnap = await wbEmpty.evaluate((el) => {
        const msgs = Array.from(el.querySelectorAll('.aiwb-msg--assistant'));
        const last = msgs[msgs.length - 1];
        const text = (last?.textContent ?? '').trim();
        const err = (last?.querySelector('.aiwb-msg__error')?.textContent ?? '').trim();
        const hasStop = Boolean(el.querySelector('[data-testid="ai-chat-stop"]'));
        return { text, err, hasStop, status: last?.querySelector('.aiwb-msg__meta')?.getAttribute('data-status') ?? '' };
      });

      const hasFriendlyGuidance =
        /配置|密钥|模型|设置|API/.test(guidanceSnap.text)
        && !guidanceSnap.hasStop
        && !/UnhandledPromiseRejection|TypeError:|Cannot read properties/.test(guidanceSnap.text)
        && !TECH_LEAK_REGEX.test(guidanceSnap.text);

      const passed = hasFriendlyGuidance && pageErrors.length === prevErrs;
      recordScenario(
        'UI-32',
        '全新空白用户（0 条记录 + 未配置模型密钥）冷启动欢迎态与温和引导验收',
        passed,
        `空库启动零异常=${pageErrors.length === prevErrs}, 停止态退出=${!guidanceSnap.hasStop}, 友好中文配置引导=${hasFriendlyGuidance}(status=${guidanceSnap.status}, 提示="${(guidanceSnap.err || unconfiguredSnap.bodyText).slice(0, 75)}")`,
        '09-ui32-empty-user-unconfigured.png',
      );
    },
  );
} finally {
  if (emptyApp) {
    await emptyApp.close().catch(() => {});
  }
  if (electronApp) {
    await electronApp.close().catch(() => {});
  }
  if (mockServer) {
    await new Promise((resolve) => mockServer.close(resolve));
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
  model: 'local-mock-openai-compatible (¥0)',
  isolatedUserDataDirs: [tempUserDataDir, emptyUserDataDir],
  seedSummary,
  scenarios,
  passedCount: scenarios.filter((s) => s.passed).length,
  totalCount: scenarios.length,
  mockRequestCount: mockState.requestLog.length,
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

const outJson = path.join(outDir, 'ui-e2e-batch6-results.json');
writeFileSync(outJson, JSON.stringify(summary, null, 2), 'utf8');
console.log(`[ui-e2e-b6] 完成：${summary.passedCount}/${summary.totalCount} 通过 | 模拟请求 ${mockState.requestLog.length} 次(¥0) | 真实数据零改动=${realDataUntouched} | 报告 JSON=${outJson}`);
