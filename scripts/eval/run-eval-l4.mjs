// LifeManager L4 成品安装包（win-unpacked/LifeManager.exe）真机冒烟验收门禁
// 特点：
//   - 真正以 app.isPackaged === true 启动打包成品，彻底防止 ISS-057（源码态通过、安装版 0 技能）复发；
//   - 默认启动零费用本机 OpenAI SSE 仿真服务（可选 --live 走真实渠道），全程通过 LM_USER_DATA_DIR / LM_NOTES_ROOT / LM_JOURNAL_ROOT 隔离；
//   - 严格校验 5 项必过硬指标：
//     1) 真库 MD5 前后零漂移；
//     2) app.isPackaged === true 且打包态运行时系统提示与 resources/skills 完整加载全部 15 套内置技能；
//     3) 桌面窗口打开与对话期间 0 控制台报错、0 页面未捕获异常；
//     4) 真实 UI 发送流式对话并触发工具调用（task.create），回复无内部标记泄露；
//     5) 新建任务真实落盘至隔离 SQLite 数据库并干净退出。
//
// 用法：
//   npm run eval:l4
//   npm run eval:l4 -- --exe release/2.3.0/win-unpacked/LifeManager.exe
//   npm run eval:l4 -- --live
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

const pkgJson = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const defaultExePath = path.join(
  repoRoot,
  'release',
  pkgJson.version,
  'win-unpacked',
  'LifeManager.exe',
);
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

const capturedSystemPrompts = [];
const capturedRequests = [];

const startMockOpenAIServer = async () => {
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
                  planDate: '2026-12-22',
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
        '（2026-12-22），并已保存到本地数据库。',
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
  checks.push({ id, title, passed, detail });
  console.log(`[eval:l4] ${passed ? 'PASS' : 'FAIL'} | ${id} ${title} -> ${detail}`);
};

let mockServer = null;
let electronApp = null;
const pageErrors = [];
const consoleErrors = [];
const mainStderrLines = [];

try {
  let providerConfig;
  if (liveMode) {
    const resolved = resolveLiveEvalConfig({ repoRoot });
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
    mockServer = await startMockOpenAIServer();
    providerConfig = {
      providerPreset: 'deepseek',
      baseUrl: mockServer.baseUrl,
      model: 'deepseek-chat',
      apiKey: 'l4-local-mock-key',
    };
  }

  const childEnv = { ...process.env };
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

  // 配置隔离环境的本地模型接口并开启流式
  await page.evaluate(async (cfg) => {
    await window.electronAPI.aiSecretSave(cfg.apiKey);
    const snapshot = await window.electronAPI.dbRead();
    const nextSettings = {
      ...(snapshot?.settings ?? {}),
      interface: {
        ...(snapshot?.settings?.interface ?? {}),
        closeAction: 'quit',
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
  }, providerConfig);

  await page.reload();
  await page.waitForLoadState('domcontentloaded');

  const aiNav = page.locator('[data-testid="sidebar-nav-11"]').first();
  await aiNav.waitFor({ state: 'visible', timeout: 25_000 });
  await aiNav.click();

  const textbox = page.getByRole('textbox', { name: 'AI 输入' });
  await textbox.waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(600);

  const beforeAssistantCount = await page.locator('.aiwb-msg--assistant').count();
  await textbox.click();
  await textbox.fill('帮我新建一个 2026-12-22 的待办任务，标题叫「L4成品包验收任务」');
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

  // 检查 1：打包态 isPackaged + 15 套内置技能完整加载（磁盘 + 运行时系统提示双重核验）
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

  // 检查 2：零页面/控制台报错
  recordCheck(
    'L4-02',
    '窗口加载与交互期间 0 控制台/页面报错',
    pageErrors.length === 0 && consoleErrors.length === 0,
    `pageErrors=${pageErrors.length}，consoleErrors=${consoleErrors.length}`,
  );

  // 检查 3：真实 UI 流式回复成功且无内部标记泄露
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

  // 检查 4：任务真实落盘至隔离 SQLite 数据库
  const persistedTasks = await page.evaluate(async () => {
    const db = await window.electronAPI.dbRead();
    return (db?.tasks ?? []).filter((t) => !t.deletedAt).map((t) => ({ id: t.id, title: t.title, planDate: t.planDate }));
  });
  const persistedOk = persistedTasks.some((t) => String(t.title).includes('L4成品包验收任务'));
  recordCheck(
    'L4-04',
    '新建任务真实落盘隔离 SQLite',
    persistedOk,
    `隔离库活跃任务数=${persistedTasks.length}，命中验收任务=${persistedOk}`,
  );

  const appProc = electronApp.process();
  await electronApp.evaluate(({ app }) => {
    setTimeout(() => app.exit(0), 50);
  }).catch(() => {});
  await Promise.race([
    new Promise((resolve) => appProc?.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 4_000)),
  ]);
  if (appProc && appProc.exitCode === null) {
    try {
      appProc.kill('SIGKILL');
    } catch {
      // ignore already exited
    }
  }
  electronApp = null;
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
    await electronApp.evaluate(({ app }) => app.exit(0)).catch(() => {});
    if (p && p.exitCode === null) {
      try {
        p.kill('SIGKILL');
      } catch {
        // ignore
      }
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

// 检查 5：真实用户数据库 MD5 零漂移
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

const allPassed = checks.length >= 5 && checks.every((c) => c.passed);
const summary = {
  version: 'eval-l4-v1',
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
process.exitCode = allPassed ? 0 : 1;
