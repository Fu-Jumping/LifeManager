// LifeManager L4 成品安装包（win-unpacked/LifeManager.exe）10 项真人桌面交互与生命周期验收门禁
// 特点：
//   - 真正以 app.isPackaged === true 启动打包成品，彻底防止 ISS-057（源码态通过、安装版 0 技能）复发；
//   - 默认启动零费用本机 OpenAI SSE 仿真服务（可选 --live 走真实渠道），全程通过 LM_USER_DATA_DIR / LM_NOTES_ROOT / LM_JOURNAL_ROOT 隔离；
//   - 严格校验 10 项必过硬指标（L4-01 ~ L4-10）：
//     L4-01) app.isPackaged === true 且打包态运行时系统提示与 resources/skills 完整加载全部 15 套内置技能；
//     L4-02) 窗口加载、多页切换与交互全程 0 控制台报错、0 页面未捕获异常；
//     L4-03) 真实 UI 发送流式对话并触发工具调用（task.create），回复无内部标记泄露；
//     L4-04) AI 新建任务真实落盘至隔离 SQLite 数据库；
//     L4-05) 本机真实用户数据（lifemanager.db / db.json / config.json）MD5 全程零漂移；
//     L4-06) 项目陪跑进度型任务直接推进交互（+1/+5 快捷按钮 + 空备注推进，防 H-05/RC-7 复发）；
//     L4-07) 界面手动修改后 AI 聊天一键撤销覆盖保护弹窗与强制撤销（防 RC-5 复发）；
//     L4-08) 设置窗口无改动关闭零误弹 + 记忆中心英文代号转中文标签（防 RC-6/RC-7 复发）；
//     L4-09) 睡眠页纯午睡安全渲染无 NaN + 空页跨午夜前一日提示（防 RC-6/RC-7 复发）；
//     L4-10) 真实触发主窗口关闭（win.close）零崩溃与零 Object has been destroyed（防 H-09 复发）。
//
// 用法：
//   npm run eval:l4
//   npm run eval:l4 -- --exe "D:\software\tools\LifeManager\LifeManager.exe"
//   npm run eval:l4 -- --live
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';
import { resolveLiveEvalConfig } from './eval-env-loader.mjs';
import { detectLeakedInternalModelMarkup } from './run-agent-live-eval.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const argv = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const eqPrefix = `--${name}=`;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === `--${name}` && argv[i + 1] && !argv[i + 1].startsWith('--')) {
      return argv[i + 1];
    }
    if (token.startsWith(eqPrefix)) {
      return token.slice(eqPrefix.length);
    }
  }
  return fallback;
};
const hasFlag = (name) => argv.includes(`--${name}`);

const formatLocalYmd = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const shiftLocalYmd = (baseDate, deltaDays) => {
  const shifted = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + deltaDays,
  );
  return formatLocalYmd(shifted);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const killProcessTree = (pid) => {
  if (!pid || !Number.isFinite(pid)) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore already exited
      }
    }
  }
};

const pkgJson = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const unpackedDir = path.join(repoRoot, 'release', pkgJson.version, 'win-unpacked');
const defaultExePath = ['Qingzhu.exe', 'LifeManager.exe']
  .map((name) => path.join(unpackedDir, name))
  .find((candidate) => existsSync(candidate))
  ?? path.join(unpackedDir, 'Qingzhu.exe');
const exePath = path.resolve(getArg('exe', defaultExePath));
const liveMode = hasFlag('live');
const outDir = path.resolve(getArg('out-dir', path.join(repoRoot, 'artifacts/eval')));
mkdirSync(outDir, { recursive: true });

if (!existsSync(exePath)) {
  console.error(`[eval:l4] 未找到打包成品可执行文件：${exePath}`);
  console.error('[eval:l4] 请先执行 npm run build 生成成品安装包后再运行 L4 冒烟验收。');
  process.exit(1);
}

const hashFileIfExists = (filePath) => {
  if (!existsSync(filePath)) return null;
  return createHash('md5').update(readFileSync(filePath)).digest('hex');
};

const listSkillDirNames = (dirPath) => {
  if (!existsSync(dirPath)) return [];
  return readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(dirPath, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort();
};

const sourceSkills = listSkillDirNames(path.join(repoRoot, 'electron/ai/skills'));
const packagedResourcesSkillsDir = path.join(path.dirname(exePath), 'resources', 'skills');
const packagedSkillsOnDisk = listSkillDirNames(packagedResourcesSkillsDir);

const realAppDir = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'lifemanager')
  : null;
const realFilesToGuard = realAppDir
  ? ['lifemanager.db', 'db.json', 'config.json'].map((f) => path.join(realAppDir, f))
  : [];
const realHashesBefore = Object.fromEntries(
  realFilesToGuard.map((filePath) => [filePath, hashFileIfExists(filePath)]),
);

const tempRoot = mkdtempSync(path.join(tmpdir(), 'lm-eval-l4-'));
const tempUserDataDir = path.join(tempRoot, 'userdata');
const tempNotesRoot = path.join(tempRoot, 'notes');
const tempJournalRoot = path.join(tempRoot, 'journals');
mkdirSync(tempUserDataDir, { recursive: true });
mkdirSync(tempNotesRoot, { recursive: true });
mkdirSync(tempJournalRoot, { recursive: true });

const nowDate = new Date();
const todayYmd = formatLocalYmd(nowDate);
const twoDaysAgoYmd = shiftLocalYmd(nowDate, -2);
const nextWeekYmd = shiftLocalYmd(nowDate, 8);

const capturedSystemPrompts = [];
const capturedRequests = [];

const startMockOpenAIServer = async (planDateYmd) => {
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url?.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ data: [{ id: 'deepseek-chat', object: 'model' }] }));
      return;
    }

    if (req.url && req.url.includes('/responses')) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: 'responses surface not enabled on mock server' } }));
      return;
    }

    let rawBody = '';
    req.on('data', (chunk) => {
      rawBody += chunk;
    });
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = JSON.parse(rawBody || '{}');
      } catch {
        parsed = {};
      }
      capturedRequests.push(parsed);

      const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
      for (const msg of messages) {
        if (msg?.role === 'system' && typeof msg.content === 'string') {
          capturedSystemPrompts.push(msg.content);
        }
      }

      const hasToolResult = messages.some((m) => m?.role === 'tool');
      const tools = Array.isArray(parsed.tools) ? parsed.tools : [];
      const taskCreateWireName =
        tools.find((t) => t?.function?.name === 'task__create' || t?.function?.name === 'task.create')
          ?.function?.name
        ?? 'task__create';

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });

      const writeChunk = (delta, finishReason = null, usage = null) => {
        const payload = {
          id: 'chatcmpl-l4-smoke',
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: parsed.model || 'l4-mock-model',
          choices: [{ index: 0, delta, finish_reason: finishReason }],
          ...(usage ? { usage } : {}),
        };
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };

      if (!hasToolResult) {
        writeChunk({
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call_l4_task_create',
              type: 'function',
              function: {
                name: taskCreateWireName,
                arguments: JSON.stringify({
                  title: 'L4成品包验收任务',
                  planDate: planDateYmd,
                }),
              },
            },
          ],
        });
        writeChunk({}, 'tool_calls', { prompt_tokens: 300, completion_tokens: 30, total_tokens: 330 });
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      const replyPieces = [
        '已为你创建今天的待办任务',
        '「L4成品包验收任务」',
        `（${planDateYmd}），并已保存到本地数据库。`,
      ];
      writeChunk({ role: 'assistant', content: replyPieces[0] });
      writeChunk({ content: replyPieces[1] });
      writeChunk({ content: replyPieces[2] });
      writeChunk({}, 'stop', { prompt_tokens: 420, completion_tokens: 45, total_tokens: 465 });
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
};

const checks = [];
const recordCheck = (id, title, passed, detail) => {
  checks.push({ id, title, passed: Boolean(passed), detail: String(detail ?? '') });
  console.log(`[eval:l4] ${passed ? 'PASS' : 'FAIL'} | ${id} ${title} -> ${detail}`);
};

let mockServer = null;
let electronApp = null;
const pageErrors = [];
const consoleErrors = [];
const mainStdoutLines = [];
const mainStderrLines = [];

try {
  let providerConfig;
  if (liveMode) {
    const resolved = resolveLiveEvalConfig({
      repoRoot,
      providerOverride: getArg('provider'),
      modelOverride: getArg('model'),
    });
    if (!resolved.hasApiKey) {
      throw new Error('--live 模式缺少测试 API 密钥（LM_EVAL_API_KEY / .env.eval.local）');
    }
    providerConfig = {
      providerPreset: resolved.providerPreset,
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      apiKey: resolved.apiKey,
    };
  } else {
    mockServer = await startMockOpenAIServer(todayYmd);
    providerConfig = {
      providerPreset: 'deepseek',
      baseUrl: mockServer.baseUrl,
      model: 'deepseek-chat',
      apiKey: 'l4-local-mock-key',
    };
  }

  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  delete childEnv.VITE_DEV_SERVER_URL;
  childEnv.LM_USER_DATA_DIR = tempUserDataDir;
  childEnv.LM_NOTES_ROOT = tempNotesRoot;
  childEnv.LM_JOURNAL_ROOT = tempJournalRoot;
  childEnv.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

  electronApp = await electron.launch({
    executablePath: exePath,
    cwd: path.dirname(exePath),
    env: childEnv,
    timeout: 45_000,
  });

  const proc = electronApp.process();
  proc?.stdout?.on('data', (chunk) => {
    const text = String(chunk).trim();
    if (text) mainStdoutLines.push(text);
  });
  proc?.stderr?.on('data', (chunk) => {
    const text = String(chunk).trim();
    if (text) mainStderrLines.push(text);
  });

  const isPackaged = await electronApp.evaluate(({ app }) => app.isPackaged);
  const page = await electronApp.firstWindow();
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.electronAPI?.aiAgentRun), { timeout: 30_000 });

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  // 配置隔离环境的本地模型接口、固定 dayStartHour=0 与跨页真机验收夹具数据
  await page.evaluate(
    async ({ cfg, today, twoDaysAgo, nextWeek }) => {
      await window.electronAPI.aiSecretSave(cfg.apiKey);
      const snapshot = await window.electronAPI.dbRead();
      const nextSettings = {
        ...(snapshot?.settings ?? {}),
        interface: {
          ...(snapshot?.settings?.interface ?? {}),
          showSplashScreen: false,
          closeAction: 'quit',
        },
        schedule: {
          ...(snapshot?.settings?.schedule ?? {}),
          dayStartHour: 0,
        },
        ai: {
          ...(snapshot?.settings?.ai ?? {}),
          providerPreset: cfg.providerPreset,
          baseUrl: cfg.baseUrl,
          model: cfg.model,
          enableStreaming: true,
          allowWellnessWrites: true,
        },
      };
      await window.electronAPI.dbUpdate('settings', nextSettings);

      const nowIso = `${today}T10:00:00.000Z`;
      const existingTasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];
      const seededProgressTask = {
        id: 'l4-prog-count',
        title: '刷完高数真题集',
        status: 'todo',
        quadrant: 'q1',
        dateMode: 'progress',
        planDate: today,
        startDate: today,
        endDate: nextWeek,
        projectMeta: { kind: 'stage', status: 'in_progress' },
        progressConfig: {
          type: 'count',
          total: 100,
          unit: '道',
          currentCount: 20,
          logs: [],
        },
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };
      await window.electronAPI.dbUpdate('tasks', [
        ...existingTasks.filter((t) => t.id !== 'l4-prog-count'),
        seededProgressTask,
      ]);

      const existingProgressRecords = Array.isArray(snapshot?.progressRecords)
        ? snapshot.progressRecords
        : [];
      await window.electronAPI.dbUpdate('progressRecords', [
        ...existingProgressRecords.filter((r) => r.id !== 'l4-pr-1'),
        {
          id: 'l4-pr-1',
          taskId: 'l4-prog-count',
          date: today,
          amount: 20,
          unit: '道',
          note: '已完成第一批',
          source: 'manager',
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
      ]);

      // 前两天有一晚跨夜睡眠（昨天故意留空用于验证空页跨午夜前一日提示），今天为纯午睡
      await window.electronAPI.dbUpdate('sleepRecords', [
        {
          id: 'l4-sleep-prev',
          date: twoDaysAgo,
          bedTime: '23:30',
          wakeTime: '07:30',
          durationMinutes: 480,
          quality: 4,
          createdAt: `${twoDaysAgo}T07:35:00.000Z`,
          updatedAt: `${twoDaysAgo}T07:35:00.000Z`,
          deletedAt: null,
        },
        {
          id: 'l4-sleep-nap',
          date: today,
          bedTime: '',
          wakeTime: '',
          durationMinutes: 35,
          naps: [
            {
              id: 'l4-nap-1',
              startTime: '13:10',
              endTime: '13:45',
              durationMinutes: 35,
            },
          ],
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
      ]);

      // 写入原始英文键名的画像字段，验证记忆中心会映射为中文「学习偏好」且不泄露 study_preference
      await window.electronAPI.aiProfileUpsert?.({
        fieldKey: 'study_preference',
        label: 'study_preference',
        valueText: '上午专注刷题，下午阅读文献',
      });
    },
    { cfg: providerConfig, today: todayYmd, twoDaysAgo: twoDaysAgoYmd, nextWeek: nextWeekYmd },
  );

  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await page.getByTestId('lm-app-shell').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => !document.getElementById('lm-boot-splash'), { timeout: 20_000 }).catch(() => {});

  // ---------------------------------------------------------------------------
  // 1) AI 助手真实 UI 流式对话与工具调用（L4-01 / L4-03 / L4-04）
  // ---------------------------------------------------------------------------
  const aiNav = page.locator('[data-testid="sidebar-nav-11"]').first();
  await aiNav.waitFor({ state: 'visible', timeout: 25_000 });
  await aiNav.click();

  const textbox = page.getByRole('textbox', { name: 'AI 输入' });
  await textbox.waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(600);

  const beforeAssistantCount = await page.locator('.aiwb-msg--assistant').count();
  await textbox.click();
  await textbox.fill(`帮我新建一个 ${todayYmd} 的待办任务，标题叫「L4成品包验收任务」`);
  await page.waitForTimeout(150);
  await page.getByRole('button', { name: '发送' }).first().click();

  // 等待真实 UI 流式回复彻底结束
  const startWait = Date.now();
  let finalReplyText = '';
  while (Date.now() - startWait < 45_000) {
    const snap = await page.evaluate((expectedCount) => {
      const sendBtn = document.querySelector('button[aria-label="发送"]');
      const stopBtn = document.querySelector('[data-testid="ai-chat-stop"]');
      const msgs = document.querySelectorAll('.aiwb-msg--assistant');
      const lastMsg = msgs[msgs.length - 1];
      const status = lastMsg?.querySelector('.aiwb-msg__meta[data-status]')?.getAttribute('data-status') ?? '';
      return {
        done: Boolean(sendBtn) && !stopBtn && msgs.length >= expectedCount && status !== 'streaming',
        text: lastMsg?.textContent ?? '',
        status,
      };
    }, beforeAssistantCount + 1);
    if (snap.done) {
      finalReplyText = snap.text;
      break;
    }
    await page.waitForTimeout(500);
  }

  // L4-01：打包态 isPackaged + 全部 15 套内置技能完整加载（磁盘 + 运行时系统提示双重核验）
  const runtimePromptCombined = capturedSystemPrompts.join('\n');
  const missingDiskSkills = sourceSkills.filter((s) => !packagedSkillsOnDisk.includes(s));
  const missingRuntimeSkills = liveMode
    ? []
    : sourceSkills.filter((s) => !runtimePromptCombined.includes(s));
  const skillsPassed =
    isPackaged === true
    && packagedSkillsOnDisk.length === sourceSkills.length
    && missingDiskSkills.length === 0
    && missingRuntimeSkills.length === 0;
  recordCheck(
    'L4-01',
    '打包态 isPackaged 与全部内置技能运行期加载',
    skillsPassed,
    `isPackaged=${isPackaged}，源码技能=${sourceSkills.length}，打包目录技能=${packagedSkillsOnDisk.length}，运行期缺失=${missingRuntimeSkills.length}`,
  );

  // L4-03：真实 UI 流式回复成功且无内部标记泄露
  const leakedMarkup = detectLeakedInternalModelMarkup(finalReplyText);
  const uiTurnPassed =
    finalReplyText.trim().length > 0
    && finalReplyText.includes('L4成品包验收任务')
    && leakedMarkup.length === 0;
  recordCheck(
    'L4-03',
    '真实 UI 流式对话与工具调用无乱码完成',
    uiTurnPassed,
    `回复长度=${finalReplyText.length}，内部标记泄露=${leakedMarkup.length}，请求轮数=${capturedRequests.length}${uiTurnPassed ? '' : `，回复片段=${finalReplyText.slice(0, 120)}`}`,
  );

  // L4-04：任务真实落盘至隔离 SQLite 数据库
  const persistedTasks = await page.evaluate(async () => {
    const db = await window.electronAPI.dbRead();
    return (db?.tasks ?? [])
      .filter((t) => !t.deletedAt)
      .map((t) => ({ id: t.id, title: t.title, planDate: t.planDate }));
  });
  const createdSmokeTask = persistedTasks.find((t) => String(t.title).includes('L4成品包验收任务'));
  const persistedOk = Boolean(createdSmokeTask);
  recordCheck(
    'L4-04',
    '新建任务真实落盘隔离 SQLite',
    persistedOk,
    `隔离库活跃任务数=${persistedTasks.length}，命中验收任务=${persistedOk}`,
  );

  // ---------------------------------------------------------------------------
  // 2) L4-07：界面手动修改后 AI 聊天一键撤销覆盖保护弹窗（必须在切走 AI 页前执行以保留横幅状态）
  // ---------------------------------------------------------------------------
  try {
    const undoBtn = page.getByRole('button', { name: /立即撤销/ }).first();
    await undoBtn.waitFor({ state: 'visible', timeout: 15_000 });

    // 模拟用户在任务页手动修改了刚由 AI 创建的任务标题与 updatedAt
    const editedTaskId = await page.evaluate(async () => {
      const snap = await window.electronAPI.dbRead();
      const target = (snap?.tasks ?? []).find(
        (t) => !t.deletedAt && String(t.title ?? '').includes('L4成品包验收任务'),
      );
      if (!target) return null;
      const nextTasks = (snap.tasks ?? []).map((t) =>
        t.id === target.id
          ? {
            ...t,
            title: `${t.title}（用户手动改过）`,
            updatedAt: new Date(Date.now() + 5000).toISOString(),
          }
          : t,
      );
      await window.electronAPI.dbUpdate('tasks', nextTasks);
      return target.id;
    });

    await undoBtn.click();
    const conflictModal = page.getByTestId('ai-undo-conflict-modal');
    await conflictModal.waitFor({ state: 'visible', timeout: 10_000 });
    const conflictText = (await conflictModal.textContent()) ?? '';
    const hasConflictCopy =
      conflictText.includes('手动修改过')
      || conflictText.includes('手动编辑过')
      || conflictText.includes('仍然撤销并覆盖')
      || conflictText.includes('仍然覆盖撤销');

    const forceBtn = conflictModal.getByRole('button', {
      name: /仍然撤销并覆盖|仍然覆盖撤销|仍要强制撤销|强制撤销|继续撤销/,
    });
    await forceBtn.click();
    await conflictModal.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.waitForTimeout(500);

    const rolledBackInDb = await page.evaluate(async (taskId) => {
      const snap = await window.electronAPI.dbRead();
      return !(snap?.tasks ?? []).some((t) => t.id === taskId && !t.deletedAt);
    }, editedTaskId);

    const l407Ok = Boolean(editedTaskId) && hasConflictCopy && rolledBackInDb;
    recordCheck(
      'L4-07',
      '界面手改后聊天撤销覆盖保护弹窗与强制撤销',
      l407Ok,
      `editedTaskId=${editedTaskId}，冲突文案匹配=${hasConflictCopy}，确认覆盖后已软删撤销=${rolledBackInDb}`,
    );
  } catch (err) {
    recordCheck(
      'L4-07',
      '界面手改后聊天撤销覆盖保护弹窗与强制撤销',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // ---------------------------------------------------------------------------
  // 3) L4-08：记忆中心英文代号转中文 + 设置窗口无改动关闭零误弹
  // ---------------------------------------------------------------------------
  try {
    // 3a. 记忆与画像中心中文标签校验
    await page.getByTestId('ai-topbar-memory-btn').click();
    const memoryModal = page.getByTestId('ai-memory-center-modal');
    await memoryModal.waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForTimeout(600);
    const memoryText = (await memoryModal.textContent()) ?? '';
    const hasChineseLabel = memoryText.includes('学习偏好');
    const hasRawSnake = memoryText.includes('study_preference');
    await page.keyboard.press('Escape');
    await memoryModal.waitFor({ state: 'hidden', timeout: 8_000 }).catch(() => {});
    await page.waitForTimeout(300);

    // 3b. 设置弹窗打开后不改任何内容直接关闭，验证无「未保存」误弹
    await page.getByTestId('lm-sidebar-user-entry').click();
    const settingsShell = page.getByTestId('user-options-paper-shell');
    await settingsShell.waitFor({ state: 'visible', timeout: 15_000 });
    // 等待异步缩放比例、AI 密钥状态等全部回填稳定
    await page.waitForTimeout(1600);
    await settingsShell.getByRole('button', { name: '关闭', exact: true }).click();
    await page.waitForTimeout(600);

    const hasFalseDirtyConfirm = await page
      .getByText(/未保存的修改|尚未保存/)
      .isVisible()
      .catch(() => false);
    const settingsStillOpen = await settingsShell.isVisible().catch(() => false);

    // 若意外弹出确认窗，尝试关闭以免阻塞后续交互测试
    if (hasFalseDirtyConfirm || settingsStillOpen) {
      const directCloseBtn = page.getByRole('button', { name: '直接关闭' });
      if (await directCloseBtn.isVisible().catch(() => false)) {
        await directCloseBtn.click();
        await page.waitForTimeout(400);
      } else {
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(400);
      }
    }

    const l408Ok = hasChineseLabel && !hasRawSnake && !hasFalseDirtyConfirm && !settingsStillOpen;
    recordCheck(
      'L4-08',
      '设置窗口无改动零误弹与记忆中心英文代号转中文',
      l408Ok,
      `学习偏好可见=${hasChineseLabel}，无原始study_preference=${!hasRawSnake}，设置零误弹=${!hasFalseDirtyConfirm}，设置已干净关闭=${!settingsStillOpen}`,
    );
  } catch (err) {
    recordCheck(
      'L4-08',
      '设置窗口无改动零误弹与记忆中心英文代号转中文',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // ---------------------------------------------------------------------------
  // 4) L4-06：项目陪跑进度型任务直接推进交互（+1/+5 按钮、无旧步长器、空备注直推）
  // ---------------------------------------------------------------------------
  try {
    await page.getByTestId('sidebar-nav-12').click();
    await page.getByTestId('project-companion-page').waitFor({ state: 'visible', timeout: 25_000 });
    await page.waitForTimeout(500);

    await page
      .locator('[data-testid="project-companion-progress-row"]', { hasText: '刷完高数真题集' })
      .first()
      .click();
    const detailPanel = page.getByTestId('project-companion-progress-detail');
    await detailPanel.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(300);

    const stepperCount = await detailPanel.locator('.pc-stepper').count();
    const plus1Btn = detailPanel.getByTestId('project-companion-detail-quick-advance-1');
    const plus5Btn = detailPanel.getByTestId('project-companion-detail-quick-advance-5');
    const plus1Visible = await plus1Btn.isVisible().catch(() => false);
    const plus5Visible = await plus5Btn.isVisible().catch(() => false);
    const plus1Text = plus1Visible ? ((await plus1Btn.textContent()) ?? '').trim() : '';
    const plus5Text = plus5Visible ? ((await plus5Btn.textContent()) ?? '').trim() : '';
    const quickLabelsOk = plus1Text.includes('+1 道') && plus5Text.includes('+5 道');

    if (plus5Visible) {
      await plus5Btn.click();
      await page.waitForTimeout(500);
    }
    // 空备注直接点击「记一次推进」
    const noteInput = detailPanel.getByRole('textbox', { name: /推进备注/ });
    if (await noteInput.isVisible().catch(() => false)) {
      await noteInput.fill('');
    }
    await detailPanel.getByRole('button', { name: '记一次推进' }).click();
    await page.waitForTimeout(600);

    const detailTextAfter = (await detailPanel.textContent()) ?? '';
    const uiShows26 = detailTextAfter.includes('26 / 100 道') || detailTextAfter.includes('26/100');
    const dbCountAfter = await page.evaluate(async () => {
      const snap = await window.electronAPI.dbRead();
      const target = (snap?.tasks ?? []).find((t) => t.id === 'l4-prog-count');
      return target?.progressConfig?.currentCount ?? null;
    });

    // 初始 20 + (+5 道) + (空备注记一次推进 +1) = 26
    const l406Ok =
      stepperCount === 0
      && plus1Visible
      && plus5Visible
      && quickLabelsOk
      && uiShows26
      && dbCountAfter === 26;
    recordCheck(
      'L4-06',
      '项目陪跑进度型任务快捷直推与空备注提交',
      l406Ok,
      `旧步长器=${stepperCount}，按钮=[${plus1Text}, ${plus5Text}]，界面显示26=${uiShows26}，落库进度=${dbCountAfter}/100`,
    );
  } catch (err) {
    recordCheck(
      'L4-06',
      '项目陪跑进度型任务快捷直推与空备注提交',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // ---------------------------------------------------------------------------
  // 5) L4-09：睡眠页纯午睡安全渲染与空页跨午夜前一日提示
  // ---------------------------------------------------------------------------
  try {
    await page.getByTestId('sidebar-nav-8').click();
    const healthScene = page.getByTestId('health-record-figma-scene');
    await healthScene.waitFor({ state: 'visible', timeout: 25_000 });
    await page.waitForTimeout(500);
    await page.locator('[data-health-section="sleep"]').click().catch(() => {});
    await page.waitForTimeout(600);

    const napSceneText = (await healthScene.textContent()) ?? '';
    const hasNaN = /\bNaN\b/.test(napSceneText);
    const hasNapInfo =
      napSceneText.includes('13:10')
      || napSceneText.includes('13:45')
      || napSceneText.includes('35')
      || napSceneText.includes('午睡')
      || napSceneText.includes('小睡');

    // 切到前一天（昨天为空睡眠日，其前一天 twoDaysAgoYmd 有跨夜睡眠记录）
    await page.getByTestId('health-prev-day-btn').click();
    await page.getByTestId('sleep-empty').waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(400);

    const overnightHint = page.getByTestId('sleep-empty-overnight-hint');
    const viewPrevBtn = page.getByTestId('sleep-empty-view-previous');
    const overnightHintVisible = await overnightHint.isVisible().catch(() => false);
    const overnightHintText = overnightHintVisible ? ((await overnightHint.textContent()) ?? '') : '';
    const hasPrevDayHintCopy = overnightHintText.includes('前一天');
    const viewPrevBtnVisible = await viewPrevBtn.isVisible().catch(() => false);

    const l409Ok =
      !hasNaN
      && hasNapInfo
      && overnightHintVisible
      && hasPrevDayHintCopy
      && viewPrevBtnVisible;
    recordCheck(
      'L4-09',
      '睡眠页纯午睡安全渲染与空页跨午夜前一日提示',
      l409Ok,
      `无NaN=${!hasNaN}，午睡渲染命中=${hasNapInfo}，跨午夜提示可见=${overnightHintVisible}，含前一天文案=${hasPrevDayHintCopy}，跳转按钮可见=${viewPrevBtnVisible}`,
    );
  } catch (err) {
    recordCheck(
      'L4-09',
      '睡眠页纯午睡安全渲染与空页跨午夜前一日提示',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // ---------------------------------------------------------------------------
  // 6) L4-10：真实关闭主窗口（win.close）零崩溃生命周期验收
  // ---------------------------------------------------------------------------
  try {
    const appProc = electronApp.process();

    // 确保当前关闭策略为 quit（不拦截为托盘驻留）
    await page.evaluate(async () => {
      const snap = await window.electronAPI.dbRead();
      await window.electronAPI.dbUpdate('settings', {
        ...(snap?.settings ?? {}),
        interface: {
          ...(snap?.settings?.interface ?? {}),
          closeAction: 'quit',
        },
      });
    });

    // 在主进程挂接未捕获异常与错误弹窗拦截器，随后异步触发真实 BrowserWindow.close()
    const closeTriggerMeta = await electronApp.evaluate(({ BrowserWindow, dialog }) => {
      if (!globalThis.__l4CloseLifecycleWired) {
        globalThis.__l4CloseLifecycleWired = true;
        dialog.showErrorBox = (title, content) => {
          process.stderr.write(`[L4_ERROR_BOX] ${String(title)} | ${String(content)}\n`);
        };
        process.on('uncaughtException', (err) => {
          process.stderr.write(`[L4_UNCAUGHT_EXCEPTION] ${err?.stack || String(err)}\n`);
        });
        process.on('unhandledRejection', (reason) => {
          process.stderr.write(`[L4_UNHANDLED_REJECTION] ${reason?.stack || String(reason)}\n`);
        });
      }

      const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
      const windowCount = wins.length;
      setTimeout(() => {
        for (const w of wins) {
          if (!w.isDestroyed()) {
            w.close();
          }
        }
      }, 80);
      return { windowCount };
    });

    const exitOutcome = await Promise.race([
      new Promise((resolve) => {
        if (!appProc || appProc.exitCode !== null) {
          resolve({ exited: true, code: appProc?.exitCode ?? 0 });
          return;
        }
        appProc.once('exit', (code) => resolve({ exited: true, code: code ?? 0 }));
      }),
      sleep(8_000).then(() => ({ exited: false, code: null })),
    ]);

    // 留出短暂缓冲让主进程 stderr/stdout 刷完
    await sleep(300);

    if (!exitOutcome.exited) {
      await electronApp.evaluate(({ app }) => {
        setTimeout(() => app.quit(), 20);
      }).catch(() => {});
      await sleep(1_500);
    }

    const combinedMainOutput = `${mainStdoutLines.join('\n')}\n${mainStderrLines.join('\n')}`;
    const combinedAllOutput = `${combinedMainOutput}\n${pageErrors.join('\n')}\n${consoleErrors.join('\n')}`;
    const hasErrorBox = combinedMainOutput.includes('[L4_ERROR_BOX]');
    const hasUncaught =
      combinedMainOutput.includes('[L4_UNCAUGHT_EXCEPTION]')
      || combinedMainOutput.includes('Uncaught Exception');
    const hasUnhandledRejection =
      combinedMainOutput.includes('[L4_UNHANDLED_REJECTION]')
      || combinedMainOutput.includes('UnhandledPromiseRejection');
    const hasDestroyedError = combinedAllOutput.includes('Object has been destroyed');

    const l410Ok =
      closeTriggerMeta.windowCount > 0
      && exitOutcome.exited
      && exitOutcome.code === 0
      && !hasErrorBox
      && !hasUncaught
      && !hasUnhandledRejection
      && !hasDestroyedError;

    recordCheck(
      'L4-10',
      '真实关闭主窗口零崩溃生命周期',
      l410Ok,
      `关闭窗口数=${closeTriggerMeta.windowCount}，自然退出=${exitOutcome.exited}(code=${exitOutcome.code})，errorBox=${hasErrorBox}，uncaught=${hasUncaught}，unhandledRejection=${hasUnhandledRejection}，destroyedErr=${hasDestroyedError}`,
    );

    if (exitOutcome.exited || (appProc && appProc.exitCode !== null)) {
      electronApp = null;
    }
  } catch (err) {
    recordCheck(
      'L4-10',
      '真实关闭主窗口零崩溃生命周期',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // L4-02：全程零页面未捕获异常与零控制台报错（覆盖整个多页交互与关窗会话）
  recordCheck(
    'L4-02',
    '窗口加载与全流程交互期间 0 控制台/页面报错',
    pageErrors.length === 0 && consoleErrors.length === 0,
    `pageErrors=${pageErrors.length}，consoleErrors=${consoleErrors.length}`,
  );
} catch (error) {
  recordCheck(
    'L4-ERR',
    '成品包启动或交互异常',
    false,
    error instanceof Error ? error.message : String(error),
  );
} finally {
  if (electronApp) {
    const p = electronApp.process();
    await electronApp.evaluate(({ app }) => {
      setTimeout(() => app.exit(0), 20);
    }).catch(() => {});
    await Promise.race([
      new Promise((resolve) => p?.once('exit', resolve)),
      sleep(3_000),
    ]);
    if (p && p.exitCode === null) {
      killProcessTree(p.pid);
      await sleep(800);
    }
  }
  if (mockServer) {
    await mockServer.close().catch(() => {});
  }
  try {
    rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // ignore transient Windows cleanup lock
  }
}

// L4-05：本机真实用户数据 MD5 零漂移
const realHashesAfter = Object.fromEntries(
  realFilesToGuard.map((filePath) => [filePath, hashFileIfExists(filePath)]),
);
const driftedFiles = realFilesToGuard.filter(
  (filePath) => realHashesBefore[filePath] !== realHashesAfter[filePath],
);
recordCheck(
  'L4-05',
  '本机真实用户数据 MD5 零漂移',
  driftedFiles.length === 0,
  driftedFiles.length === 0
    ? `已核验 ${realFilesToGuard.length} 份本机文件全部未改动`
    : `检测到改动：${driftedFiles.join(', ')}`,
);

// 按 L4-01 ~ L4-10 顺序整理输出（异常项排在末尾）
const sortKeyForId = (id) => {
  const match = /^L4-(\d+)$/.exec(id);
  return match ? Number(match[1]) : 999;
};
checks.sort((a, b) => sortKeyForId(a.id) - sortKeyForId(b.id));

const allPassed = checks.length >= 10 && checks.every((c) => c.passed);
const summary = {
  version: 'eval-l4-v2',
  anchorDate: todayYmd,
  anchorWeekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][nowDate.getDay()],
  generatedAt: new Date().toISOString(),
  exePath,
  liveMode,
  allPassed,
  checks,
  pageErrors,
  consoleErrors,
};

const outJsonPath = path.join(outDir, 'eval-l4-smoke.json');
writeFileSync(outJsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

console.log(`\n[eval:l4] ${allPassed ? 'PASS' : 'FAIL'} — ${checks.filter((c) => c.passed).length}/${checks.length} 项通过 | 结果已保存：${outJsonPath}`);
process.exit(allPassed ? 0 : 1);
