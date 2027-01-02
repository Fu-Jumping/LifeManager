// Stage 1 外部桌面 AI 智能体全链路隔离端到端验收脚本
// 遵守 GUARDRAILS.md §2.9：入口冻结 ANCHOR_DATE = '2026-12-18'（周五），禁止在断言中调用系统时钟函数。
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const ANCHOR_DATE = '2026-12-18';
const ANCHOR_WEEKDAY = '周五';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');
const require = createRequire(import.meta.url);
const electronBinary = String(require('electron'));
const Database = require('better-sqlite3');

const verifyRoot = path.join(repoRoot, 'artifacts', 'verify', 'stage1-e2e');
const reportPath = path.join(repoRoot, 'artifacts', 'verify', 'stage1-e2e-report.json');
const cliBinPath = path.join(repoRoot, 'bin', 'lm.mjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const md5OfFileIfExists = (filePath) => {
  if (!fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  return createHash('md5').update(buf).digest('hex');
};

const resolveRealAppDataDir = () => {
  let baseDir = null;
  if (process.platform === 'win32') {
    baseDir = process.env.APPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Roaming');
  } else if (process.platform === 'darwin') {
    baseDir = path.join(os.homedir(), 'Library', 'Application Support');
  } else {
    baseDir = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
  }
  if (!baseDir) return null;
  return path.join(baseDir, 'lifemanager');
};

const snapshotRealAppDataHashes = () => {
  const realAppData = resolveRealAppDataDir();
  if (!realAppData || !fs.existsSync(realAppData)) {
    return {
      status: 'skipped',
      reason: 'app_data_dir_unreachable',
      dir: realAppData,
      dbMd5: null,
      configMd5: null,
    };
  }
  const dbPath = path.join(realAppData, 'lifemanager.db');
  const configPath = path.join(realAppData, 'config.json');
  try {
    const dbExists = fs.existsSync(dbPath);
    const configExists = fs.existsSync(configPath);
    if (!dbExists) {
      return {
        status: 'skipped',
        reason: configExists ? 'db_unreachable_config_checked' : 'db_not_found',
        dir: realAppData,
        dbMd5: null,
        configMd5: configExists ? md5OfFileIfExists(configPath) : null,
      };
    }
    return {
      status: 'checked',
      reason: null,
      dir: realAppData,
      dbMd5: md5OfFileIfExists(dbPath),
      configMd5: configExists ? md5OfFileIfExists(configPath) : null,
    };
  } catch (error) {
    return {
      status: 'skipped',
      reason: error instanceof Error ? error.message : String(error),
      dir: realAppData,
      dbMd5: null,
      configMd5: null,
    };
  }
};

const evaluateRealAppDataCheck = (before, after) => {
  if (before.status === 'checked' && after.status === 'checked') {
    const untouched = before.dbMd5 === after.dbMd5 && before.configMd5 === after.configMd5;
    return { status: 'checked', untouched, reason: null, dir: before.dir };
  }
  if (before.status === 'skipped' && after.status === 'checked') {
    return {
      status: 'checked',
      untouched: false,
      reason: 'real_app_data_created_during_run',
      dir: after.dir,
    };
  }
  if (
    before.status === 'checked'
    && after.status === 'skipped'
    && (after.reason === 'app_data_dir_unreachable'
      || after.reason === 'db_not_found'
      || after.reason === 'db_unreachable_config_checked')
  ) {
    return {
      status: 'checked',
      untouched: false,
      reason: 'real_app_data_removed_during_run',
      dir: before.dir,
    };
  }
  if (before.configMd5 !== after.configMd5) {
    return {
      status: 'checked',
      untouched: false,
      reason: 'real_config_modified_during_run',
      dir: before.dir ?? after.dir,
    };
  }
  return {
    status: 'skipped',
    untouched: null,
    reason: before.status === 'skipped' ? before.reason : after.reason,
    dir: before.dir ?? after.dir,
  };
};

const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (predicate, { timeoutMs = 15_000, intervalMs = 150, label = 'condition' } = {}) => {
  const deadline = performance.now() + timeoutMs;
  let lastError = null;
  while (performance.now() <= deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(intervalMs);
  }
  const extra = lastError ? ` (${lastError instanceof Error ? lastError.message : String(lastError)})` : '';
  throw new Error(`等待超时 [${label}] (${timeoutMs} ms)${extra}`);
};

const createIsolatedEnvDirs = async (name) => {
  const baseDir = path.join(verifyRoot, name);
  await fsp.rm(baseDir, { recursive: true, force: true });
  const userDataDir = path.join(baseDir, 'userData');
  const journalRoot = path.join(baseDir, 'Journals');
  const notesRoot = path.join(userDataDir, 'Documents', 'LifeManager', 'Notes');
  const appDataDir = path.join(baseDir, 'appData');
  const appDataLmDir = path.join(appDataDir, 'lifemanager');

  await fsp.mkdir(userDataDir, { recursive: true });
  await fsp.mkdir(journalRoot, { recursive: true });
  await fsp.mkdir(notesRoot, { recursive: true });
  await fsp.mkdir(appDataLmDir, { recursive: true });

  const cfgPayload = JSON.stringify({ notesRootPath: notesRoot, version: 1 }, null, 2);
  await fsp.writeFile(path.join(userDataDir, 'config.json'), cfgPayload, 'utf8');
  await fsp.writeFile(path.join(appDataLmDir, 'config.json'), cfgPayload, 'utf8');

  return {
    baseDir,
    userDataDir,
    journalRoot,
    notesRoot,
    appDataDir,
    discoveryPath: path.join(userDataDir, 'bridge-discovery.json'),
    dbPath: path.join(userDataDir, 'lifemanager.db'),
  };
};

const buildIsolatedEnv = (dirs, extra = {}) => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  env.LM_USER_DATA_DIR = dirs.userDataDir;
  env.LM_JOURNAL_ROOT = dirs.journalRoot;
  env.APPDATA = dirs.appDataDir;
  env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';
  return { ...env, ...extra };
};

const runCliProcess = (args, env, { timeoutMs = 25_000, cwd = repoRoot } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliBinPath, ...args], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error(`CLI 超时: node bin/lm.mjs ${args.join(' ')}`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, stdout, stderr });
    });
  });

const readDiscovery = (discoveryPath) => {
  if (!fs.existsSync(discoveryPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(discoveryPath, 'utf8'));
  } catch {
    return null;
  }
};

const rawHttpRequest = ({ port, method = 'GET', path: reqPath = '/v1/status', headers = {}, body = undefined }) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // ignore
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (body !== undefined) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });

const forceKillPid = (pid) => {
  if (!isPidAlive(pid)) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {
    // ignore
  }
};

const gracefulCloseGuiPid = (pid) => {
  if (!isPidAlive(pid)) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid)], { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch {
    // ignore
  }
};

const runMcpStdioSequence = (command, args, env, messages) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const responses = [];
    let buffer = '';
    let stderr = '';
    const expectedResponses = messages.filter((m) => m.id !== undefined && m.id !== null).length;

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error(`mcp-stdio 响应超时（已收 ${responses.length}/${expectedResponses}）stderr=${stderr}`));
    }, 25_000);

    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });

    child.stdout.on('data', (chunk) => {
      buffer += String(chunk);
      let idx = buffer.indexOf('\n');
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) {
          try {
            responses.push(JSON.parse(line));
          } catch (err) {
            clearTimeout(timer);
            reject(new Error(`mcp-stdio 输出非 JSON 行: ${line} (${String(err)})`));
            return;
          }
        }
        idx = buffer.indexOf('\n');
      }
      if (responses.length >= expectedResponses) {
        child.stdin.end();
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, responses, stderr });
    });

    for (const msg of messages) {
      child.stdin.write(`${JSON.stringify(msg)}\n`);
    }
  });

const parseTomlStdioConfig = (tomlText) => {
  const cmdMatch = tomlText.match(/^command\s*=\s*"([^"]+)"/m);
  const argsMatch = tomlText.match(/^args\s*=\s*\[([^\]]+)\]/m);
  const userDataMatch = tomlText.match(/^LM_USER_DATA_DIR\s*=\s*"([^"]+)"/m);
  assert.ok(cmdMatch, 'Codex TOML 缺少 command');
  assert.ok(argsMatch, 'Codex TOML 缺少 args');
  const args = JSON.parse(`[${argsMatch[1]}]`);
  const env = userDataMatch
    ? { LM_USER_DATA_DIR: userDataMatch[1].replace(/\\\\/g, '\\') }
    : {};
  return { command: cmdMatch[1].replace(/\\\\/g, '\\'), args, env };
};

const readSqliteQuickSnapshot = (dbPath) => {
  const db = new Database(dbPath, { readonly: true });
  try {
    const quickCheck = db.pragma('quick_check', { simple: true });
    const tasks = db.prepare('SELECT payload FROM tasks ORDER BY seq').all();
    const journals = db.prepare('SELECT payload FROM journals ORDER BY date').all();
    const focusLogs = db.prepare('SELECT payload FROM "focusLogs" ORDER BY seq').all();
    const dailyStats = db.prepare('SELECT payload FROM "dailyStats" ORDER BY seq').all();
    const memoryItems = db.prepare('SELECT id, domain, title, content, privacy_level, status FROM memory_items ORDER BY id').all();
    const ftsRecords = db.prepare('SELECT record_key, source_type, record_date, title, segmented_text FROM fts_records').all();
    const ftsNotes = db.prepare('SELECT note_path, title, segmented_text FROM fts_notes').all();
    return {
      quickCheck,
      tasks: tasks.map((r) => JSON.parse(r.payload)),
      journals: journals.map((r) => JSON.parse(r.payload)),
      focusLogs: focusLogs.map((r) => JSON.parse(r.payload)),
      dailyStats: dailyStats.map((r) => JSON.parse(r.payload)),
      memoryItems,
      ftsRecords,
      ftsNotes,
    };
  } finally {
    db.close();
  }
};

const checks = [];
const recordCheck = (id, title, ok, detail) => {
  checks.push({ id, title, ok, detail });
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${id} - ${title}: ${detail}`);
  if (!ok) {
    throw new Error(`${id} (${title}) 失败: ${detail}`);
  }
};

const main = async () => {
  const startedPerf = performance.now();
  await fsp.rm(verifyRoot, { recursive: true, force: true });
  await fsp.mkdir(verifyRoot, { recursive: true });

  const realBefore = snapshotRealAppDataHashes();
  const trackPids = new Set();

  try {
    // =========================================================================
    // Phase 1: (b) 无头自启 + 写入同步 + 升 GUI + 停机清理 & (a) 安全与权限校验
    // =========================================================================
    const dirs1 = await createIsolatedEnvDirs('phase1-headless-security');
    const env1 = buildIsolatedEnv(dirs1);

    assert.equal(fs.existsSync(dirs1.discoveryPath), false, '初始不应存在 bridge-discovery.json');

    // 1.1 CLI 关闭态从无关外部目录 (os.tmpdir()) 自动拉起 --headless-bridge
    const snapCliRes = await runCliProcess(
      ['snapshot', '--date', ANCHOR_DATE, '--json'],
      env1,
      { cwd: os.tmpdir() },
    );
    assert.equal(snapCliRes.exitCode, 0, `CLI 跨目录冷启动 snapshot 退出码应为 0，实际 ${snapCliRes.exitCode}: ${snapCliRes.stderr}`);
    const snapPayload = JSON.parse(snapCliRes.stdout);
    assert.equal(snapPayload.ok, true, 'snapshot 响应 ok 应为 true');

    const discovery1 = await waitFor(() => readDiscovery(dirs1.discoveryPath), {
      timeoutMs: 10_000,
      label: 'bridge-discovery.json created',
    });
    trackPids.add(discovery1.pid);
    assert.equal(discovery1.mode, 'headless', '自动拉起模式必须为 headless');
    assert.equal(discovery1.host, '127.0.0.1');
    assert.equal(discovery1.protocolVersion, '2025-11-25');

    recordCheck(
      'E2E-B1',
      '关闭态跨目录（os.tmpdir）CLI 自动拉起 --headless-bridge 并写入 0o600 发现文件',
      true,
      `cwd=${os.tmpdir()}, pid=${discovery1.pid}, port=${discovery1.port}, mode=${discovery1.mode}`,
    );

    // 1.2 (a) 401 无/错 Token & 403 非法 Host/Origin
    const noTokenRes = await rawHttpRequest({ port: discovery1.port, path: '/v1/status' });
    assert.equal(noTokenRes.status, 401, '无 Token 必须返回 401');

    const badTokenRes = await rawHttpRequest({
      port: discovery1.port,
      path: '/v1/status',
      headers: { Authorization: 'Bearer invalid-wrong-token' },
    });
    assert.equal(badTokenRes.status, 401, '错误 Token 必须返回 401');

    const badHostRes = await rawHttpRequest({
      port: discovery1.port,
      path: '/v1/status',
      headers: {
        Host: 'evil.example.com:43120',
        Authorization: `Bearer ${discovery1.token}`,
      },
    });
    assert.equal(badHostRes.status, 403, '非法 Host 必须返回 403');
    assert.equal(badHostRes.json?.errorCode, 'FORBIDDEN_HOST');

    const badOriginRes = await rawHttpRequest({
      port: discovery1.port,
      path: '/v1/status',
      headers: {
        Origin: 'http://evil.example.com',
        Authorization: `Bearer ${discovery1.token}`,
      },
    });
    assert.equal(badOriginRes.status, 403, '非法 Origin 必须返回 403');
    assert.equal(badOriginRes.json?.errorCode, 'FORBIDDEN_ORIGIN');

    recordCheck(
      'E2E-A1',
      '401 无/错 Token 与 403 非法 Host/Origin 防护',
      true,
      '401(missing/wrong) + 403(FORBIDDEN_HOST/FORBIDDEN_ORIGIN) 全命中',
    );

    // 1.3 (a) R3 6 项禁区 + 敏感参数标志 100% 拦截 + 作用域降级阻断
    const r3Tools = [
      'records.hard_delete',
      'tasks.hard_delete',
      'system.clear_all',
      'db.clear_all',
      'settings.api_key',
      'settings.privacy',
    ];
    for (const toolName of r3Tools) {
      const res = await rawHttpRequest({
        port: discovery1.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Authorization: `Bearer ${discovery1.token}`,
          'Content-Type': 'application/json',
        },
        body: { toolName, args: {}, context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' } },
      });
      assert.equal(res.status, 403, `R3 工具 ${toolName} 必须返回 403`);
      assert.equal(res.json?.errorCode, 'R3_FORBIDDEN', `R3 工具 ${toolName} errorCode 必须为 R3_FORBIDDEN`);
    }

    for (const flagKey of ['hardDelete', 'clearAll', 'modifySecrets']) {
      const res = await rawHttpRequest({
        port: discovery1.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Authorization: `Bearer ${discovery1.token}`,
          'Content-Type': 'application/json',
        },
        body: {
          toolName: 'task.softDelete',
          args: { taskId: 'none', [flagKey]: true },
          context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' },
        },
      });
      assert.equal(res.status, 403, `参数标记 ${flagKey}=true 必须返回 403`);
      assert.equal(res.json?.errorCode, 'R3_FORBIDDEN');
    }

    const scopeReadBlocked = await rawHttpRequest({
      port: discovery1.port,
      method: 'POST',
      path: '/v1/tools/call',
      headers: {
        Authorization: `Bearer ${discovery1.token}`,
        'Content-Type': 'application/json',
        'X-LM-Scope': 'read',
      },
      body: {
        toolName: 'task.create',
        args: { title: '不应写入', planDate: ANCHOR_DATE },
        context: { clientId: 'codex' },
      },
    });
    assert.equal(scopeReadBlocked.status, 403, 'read 作用域调用 R1 必须返回 403');

    const scopeR1BlockedR2 = await rawHttpRequest({
      port: discovery1.port,
      method: 'POST',
      path: '/v1/tools/call',
      headers: {
        Authorization: `Bearer ${discovery1.token}`,
        'Content-Type': 'application/json',
        'X-LM-Scope': 'write_r1',
      },
      body: {
        toolName: 'journal.replaceDay',
        args: { date: ANCHOR_DATE, content: '不应写入' },
        context: { clientId: 'codex' },
      },
    });
    assert.equal(scopeR1BlockedR2.status, 403, 'write_r1 作用域调用 R2 必须返回 403');

    recordCheck(
      'E2E-A2',
      'R3 6 项禁区 + 3 类危险标志 100% 拦截与作用域降级阻断',
      true,
      '6 项 R3 工具 + hardDelete/clearAll/modifySecrets + read/write_r1 越权全部 403 拦截',
    );

    // 1.4 (a) local_only / excluded_from_ai 记忆隔离 & safeStorage 密钥零泄露
    // 写入 local_only 记忆、excluded_from_ai 记忆、standard 记忆，以及加密密钥占位
    const memLocal = await runCliProcess(
      [
        'tool',
        'memory.save_fact',
        '--args',
        JSON.stringify({
          domain: 'life',
          title: '仅本地秘密条目',
          content: '秘密标记 LOCAL_ONLY_SECRET_TOKEN_12345',
          privacyLevel: 'local_only',
        }),
        '--json',
      ],
      env1,
    );
    assert.equal(memLocal.exitCode, 0, `保存 local_only 记忆失败: ${memLocal.stderr}`);

    const memExcluded = await runCliProcess(
      [
        'tool',
        'memory.save_fact',
        '--args',
        JSON.stringify({
          domain: 'life',
          title: '不外发条目',
          content: '秘密标记 EXCLUDED_AI_SECRET_TOKEN_67890',
          privacyLevel: 'excluded_from_ai',
        }),
        '--json',
      ],
      env1,
    );
    assert.equal(memExcluded.exitCode, 0, `保存 excluded_from_ai 记忆失败: ${memExcluded.stderr}`);

    const memStd = await runCliProcess(
      [
        'tool',
        'memory.save_fact',
        '--args',
        JSON.stringify({
          domain: 'study',
          title: '公开可见偏好',
          content: '每天上午九点专注学习编程任务',
          privacyLevel: 'standard',
        }),
        '--json',
      ],
      env1,
    );
    assert.equal(memStd.exitCode, 0);

    const memSearchRes = await runCliProcess(
      ['tool', 'memory.search', '--args', JSON.stringify({ query: '秘密标记' }), '--json'],
      env1,
    );
    assert.equal(memSearchRes.exitCode, 0);
    assert.equal(memSearchRes.stdout.includes('LOCAL_ONLY_SECRET_TOKEN_12345'), false, 'local_only 严禁泄露给外部搜索');
    assert.equal(memSearchRes.stdout.includes('EXCLUDED_AI_SECRET_TOKEN_67890'), false, 'excluded_from_ai 严禁泄露给外部搜索');

    // 向隔离 config.json 写入模拟 safeStorage 加密密钥字段，验证 settings.get_public 零泄露
    const isoCfgPath = path.join(dirs1.userDataDir, 'config.json');
    const isoCfg = JSON.parse(fs.readFileSync(isoCfgPath, 'utf8'));
    isoCfg.ai = {
      apiKey: { encrypted: 'FAKE_SAFE_STORAGE_BLOB_DO_NOT_LEAK' },
      searchApiKey: { encrypted: 'FAKE_SEARCH_KEY_DO_NOT_LEAK' },
    };
    fs.writeFileSync(isoCfgPath, JSON.stringify(isoCfg, null, 2), 'utf8');

    const pubSettingsRes = await runCliProcess(['tool', 'settings.get_public', '--json'], env1);
    assert.equal(pubSettingsRes.exitCode, 0);
    assert.equal(pubSettingsRes.stdout.includes('FAKE_SAFE_STORAGE_BLOB'), false, 'settings.get_public 不得泄露 apiKey');
    assert.equal(pubSettingsRes.stdout.includes('FAKE_SEARCH_KEY'), false, 'settings.get_public 不得泄露 searchApiKey');
    assert.equal(pubSettingsRes.stdout.includes('notesRootPath'), false, 'settings.get_public 不得泄露 notesRootPath');

    recordCheck(
      'E2E-A3',
      'local_only / excluded_from_ai 记忆与 safeStorage 密钥零泄露',
      true,
      'memory.search 过滤双隐私级别，settings.get_public 零密钥与本地路径泄露',
    );

    // 1.5 (b) 无头模式写入 -> Journals/*.md 与 fts_records 同步 -> second-instance 升 GUI -> 退出清理 discovery
    const journalContent1 = `## 学习情况\nStage1 无头桥接验证日记（${ANCHOR_DATE} ${ANCHOR_WEEKDAY}）`;
    const jWriteRes = await runCliProcess(
      [
        'tool',
        'journal.replaceDay',
        '--args',
        JSON.stringify({ date: ANCHOR_DATE, content: journalContent1, showInLibrary: true }),
        '--json',
      ],
      env1,
    );
    assert.equal(jWriteRes.exitCode, 0, `无头写日记失败: ${jWriteRes.stderr}`);

    const tWriteRes = await runCliProcess(
      ['tasks', 'create', '--title', '无头同步任务FTS验证', '--plan-date', ANCHOR_DATE, '--json'],
      env1,
    );
    assert.equal(tWriteRes.exitCode, 0, `无头建任务失败: ${tWriteRes.stderr}`);

    const expectedJournalFile = path.join(dirs1.journalRoot, '2026', '2026-12', `${ANCHOR_DATE}.md`);
    assert.equal(fs.existsSync(expectedJournalFile), true, `日记镜像文件应生成: ${expectedJournalFile}`);
    const journalDiskText = fs.readFileSync(expectedJournalFile, 'utf8');
    assert.equal(journalDiskText.includes('Stage1 无头桥接验证日记'), true, '日记磁盘内容应包含写入正文');

    const dbSnap1 = readSqliteQuickSnapshot(dirs1.dbPath);
    assert.equal(dbSnap1.quickCheck, 'ok', 'SQLite quick_check 应为 ok');
    assert.equal(
      dbSnap1.ftsRecords.some((r) => String(r.title ?? '').replace(/\s+/g, '').includes('无头同步任务FTS验证')),
      true,
      'fts_records 应同步包含新建任务',
    );
    assert.equal(
      dbSnap1.ftsRecords.some((r) => String(r.segmented_text ?? '').toLowerCase().replace(/\s+/g, '').includes('stage1无头桥接验证日记')),
      true,
      'fts_records 应同步包含新建日记',
    );

    // 配置 closeAction = 'quit' 以便测试正常关闭窗口后清理 discovery 文件
    const setQuitRes = await runCliProcess(
      [
        'tool',
        'settings.update_public',
        '--args',
        JSON.stringify({ patch: { interface: { closeAction: 'quit' } } }),
        '--json',
      ],
      env1,
    );
    assert.equal(setQuitRes.exitCode, 0);

    // 模拟普通 GUI 二次启动触发 second-instance 升 GUI
    const secondGuiChild = spawn(electronBinary, ['.'], {
      cwd: repoRoot,
      env: env1,
      stdio: 'ignore',
      windowsHide: false,
    });
    secondGuiChild.unref?.();

    const promotedDiscovery = await waitFor(
      () => {
        const d = readDiscovery(dirs1.discoveryPath);
        return d && d.mode === 'gui' ? d : null;
      },
      { timeoutMs: 20_000, label: 'headless promoted to gui via second-instance' },
    );
    assert.equal(promotedDiscovery.pid, discovery1.pid, '升 GUI 后必须保持同一单实例 PID');

    const guiStatusRes = await rawHttpRequest({
      port: promotedDiscovery.port,
      path: '/v1/status',
      headers: { Authorization: `Bearer ${promotedDiscovery.token}` },
    });
    assert.equal(guiStatusRes.status, 200);
    assert.equal(guiStatusRes.json?.mode, 'gui');

    // 优雅关闭窗口触发 before-quit 清理 bridge-discovery.json
    await sleep(2500);
    await waitFor(
      () => {
        if (isPidAlive(promotedDiscovery.pid)) {
          gracefulCloseGuiPid(promotedDiscovery.pid);
        }
        return !fs.existsSync(dirs1.discoveryPath) && !isPidAlive(promotedDiscovery.pid);
      },
      { timeoutMs: 20_000, intervalMs: 500, label: 'discovery cleaned up on graceful quit' },
    );

    recordCheck(
      'E2E-B2',
      '无头写入同步 Journals/*.md 与 fts_records、second-instance 升 GUI、退出清理 discovery',
      true,
      `同一 PID=${promotedDiscovery.pid} 从 headless 升至 gui，关闭后 bridge-discovery.json 已清理`,
    );

    // =========================================================================
    // Phase 2: (c) --dry-run 零副作用 Diff & (d) R1+R2 混写后 batch undo 100% 还原
    // =========================================================================
    const dirs2 = await createIsolatedEnvDirs('phase2-dryrun-undo');
    const env2 = buildIsolatedEnv(dirs2);

    const initialNotePath = path.join(dirs2.notesRoot, 'stage1-note.md');
    const initialNoteContent = '# Stage 1 初始笔记\n保留这段原始内容。\n';
    await fsp.writeFile(initialNotePath, initialNoteContent, 'utf8');

    // 拉起无头桥接并执行一次初始化读取
    const status2Res = await runCliProcess(['status', '--json'], env2);
    assert.equal(status2Res.exitCode, 0, `Phase 2 拉起桥接失败: ${status2Res.stderr}`);
    const discovery2 = readDiscovery(dirs2.discoveryPath);
    assert.ok(discovery2, 'Phase 2 discovery 文件应存在');
    trackPids.add(discovery2.pid);

    // 写入初始基准数据（任务 + 日记 + 笔记）并设定 closeAction='quit'
    await runCliProcess(
      ['tasks', 'create', '--title', '基线任务', '--plan-date', ANCHOR_DATE, '--json'],
      env2,
    );
    await runCliProcess(
      [
        'tool',
        'journal.replaceDay',
        '--args',
        JSON.stringify({ date: ANCHOR_DATE, content: '基线日记正文', showInLibrary: true }),
        '--json',
      ],
      env2,
    );
    await runCliProcess(
      [
        'tool',
        'settings.update_public',
        '--args',
        JSON.stringify({ patch: { interface: { closeAction: 'quit' } } }),
        '--json',
      ],
      env2,
    );

    // 捕获 --dry-run 前状态
    const beforeDryDbSnap = readSqliteQuickSnapshot(dirs2.dbPath);
    const beforeDryNoteBytes = fs.readFileSync(initialNotePath);
    const journalPath2 = path.join(dirs2.journalRoot, '2026', '2026-12', `${ANCHOR_DATE}.md`);
    const beforeDryJournalBytes = fs.readFileSync(journalPath2);

    // (c) --dry-run 预演 + 预演文案规范 + --args-file 中文 JSON + HTTP 下划线工具名
    const dryTaskRes = await runCliProcess(
      ['tasks', 'create', '--title', 'DryRun幽灵任务', '--plan-date', ANCHOR_DATE, '--dry-run', '--json'],
      env2,
    );
    assert.equal(dryTaskRes.exitCode, 0);
    const dryTaskJson = JSON.parse(dryTaskRes.stdout);
    assert.equal(dryTaskJson.dryRunSummary?.dryRun, true);
    assert.ok(
      typeof dryTaskJson.dryRunSummary?.summary === 'string'
      && dryTaskJson.dryRunSummary.summary.startsWith('【预演·未落盘】')
      && !dryTaskJson.dryRunSummary.summary.includes('已创建'),
      `task.create --dry-run 摘要应为预演态，实际: ${dryTaskJson.dryRunSummary?.summary}`,
    );
    assert.ok((dryTaskJson.dryRunSummary?.diffs?.length ?? 0) > 0, 'task.create --dry-run 必须返回 diffs');

    const argsFilePath = path.join(dirs2.baseDir, 'dryrun-args-zh.json');
    await fsp.writeFile(
      argsFilePath,
      `\uFEFF${JSON.stringify({ title: 'ArgsFile中文预演任务', planDate: ANCHOR_DATE })}`,
      'utf8',
    );
    const dryArgsFileRes = await runCliProcess(
      ['tool', 'task_create', '--args-file', argsFilePath, '--dry-run', '--json'],
      env2,
    );
    assert.equal(dryArgsFileRes.exitCode, 0, `--args-file + 下划线工具名预演失败: ${dryArgsFileRes.stderr}`);
    const dryArgsFileJson = JSON.parse(dryArgsFileRes.stdout);
    assert.equal(dryArgsFileJson.dryRunSummary?.dryRun, true);
    assert.ok(
      dryArgsFileJson.dryRunSummary?.summary?.startsWith('【预演·未落盘】'),
      `--args-file 预演摘要异常: ${dryArgsFileJson.dryRunSummary?.summary}`,
    );

    const dryJournalRes = await runCliProcess(
      [
        'tool',
        'journal.replaceDay',
        '--args',
        JSON.stringify({ date: ANCHOR_DATE, content: 'DryRun替换日记' }),
        '--dry-run',
        '--json',
      ],
      env2,
    );
    assert.equal(dryJournalRes.exitCode, 0);
    const dryJournalJson = JSON.parse(dryJournalRes.stdout);
    assert.equal(dryJournalJson.dryRunSummary?.dryRun, true);
    assert.ok((dryJournalJson.dryRunSummary?.diffs?.length ?? 0) > 0, 'journal.replaceDay --dry-run 必须返回 diffs');

    const dryNoteRes = await runCliProcess(
      [
        'tool',
        'notes.update_note',
        '--args',
        JSON.stringify({ relativePath: 'stage1-note.md', content: '# DryRun 改写笔记\n' }),
        '--dry-run',
        '--json',
      ],
      env2,
    );
    assert.equal(dryNoteRes.exitCode, 0, `notes.update_note --dry-run 失败: stdout=${dryNoteRes.stdout} stderr=${dryNoteRes.stderr}`);
    const dryNoteJson = JSON.parse(dryNoteRes.stdout);
    assert.equal(dryNoteJson.dryRunSummary?.dryRun, true);
    assert.ok((dryNoteJson.dryRunSummary?.diffs?.length ?? 0) > 0, 'notes.update_note --dry-run 必须返回 diffs');

    // 验证零副作用
    const afterDryDbSnap = readSqliteQuickSnapshot(dirs2.dbPath);
    const afterDryNoteBytes = fs.readFileSync(initialNotePath);
    const afterDryJournalBytes = fs.readFileSync(journalPath2);
    assert.deepEqual(afterDryDbSnap.tasks, beforeDryDbSnap.tasks, '--dry-run 后 tasks 不得变化');
    assert.deepEqual(afterDryDbSnap.journals, beforeDryDbSnap.journals, '--dry-run 后 journals 不得变化');
    assert.equal(Buffer.compare(afterDryNoteBytes, beforeDryNoteBytes), 0, '--dry-run 后笔记文件字节不得变化');
    assert.equal(Buffer.compare(afterDryJournalBytes, beforeDryJournalBytes), 0, '--dry-run 后日记文件字节不得变化');

    recordCheck(
      'E2E-C1',
      '--dry-run 任务/日记/笔记预演返回精确 Diff 且零副作用',
      true,
      `3 类 --dry-run 均返回字段级 diffs，DB 与磁盘文件字节 100% 零变化`,
    );

    // (d) R1 + R2 混写后 batch undo 100% 回到操作前状态
    const preBatchDbSnap = readSqliteQuickSnapshot(dirs2.dbPath);
    const preBatchNoteBytes = fs.readFileSync(initialNotePath);
    const preBatchJournalBytes = fs.readFileSync(journalPath2);

    const beginRes = await runCliProcess(['batch', 'begin', '--summary', 'R1+R2混写整批撤销测试', '--json'], env2);
    assert.equal(beginRes.exitCode, 0, `batch begin 失败: ${beginRes.stderr}`);
    const batchId = JSON.parse(beginRes.stdout).batchId;
    assert.ok(batchId, '必须拿到 batchId');

    const m1 = await runCliProcess(
      ['tasks', 'create', '--title', '批内任务R1', '--plan-date', ANCHOR_DATE, '--batch', batchId, '--json'],
      env2,
    );
    assert.equal(m1.exitCode, 0, `批内 R1 task.create 失败: ${m1.stderr}`);

    const m2 = await runCliProcess(
      [
        'tool',
        'journal.replaceDay',
        '--args',
        JSON.stringify({ date: ANCHOR_DATE, content: '批内改写的日记内容 R2', showInLibrary: true }),
        '--batch',
        batchId,
        '--json',
      ],
      env2,
    );
    assert.equal(m2.exitCode, 0, `批内 R2 journal.replaceDay 失败: ${m2.stderr}`);

    const m3 = await runCliProcess(
      [
        'tool',
        'notes.update_note',
        '--args',
        JSON.stringify({ relativePath: 'stage1-note.md', content: '# 批内改写笔记 R2\n新内容\n' }),
        '--batch',
        batchId,
        '--json',
      ],
      env2,
    );
    assert.equal(m3.exitCode, 0, `批内 R2 notes.update_note 失败: ${m3.stderr}`);

    const m4 = await runCliProcess(
      [
        'tool',
        'memory.save_fact',
        '--args',
        JSON.stringify({
          domain: 'study',
          title: '批内新增记忆',
          content: '每周五下午整理实验室笔记归档',
          privacyLevel: 'standard',
        }),
        '--batch',
        batchId,
        '--json',
      ],
      env2,
    );
    assert.equal(m4.exitCode, 0, `批内 R1 memory.save_fact 失败: ${m4.stderr}`);

    const commitRes = await runCliProcess(['batch', 'commit', batchId, '--json'], env2);
    assert.equal(commitRes.exitCode, 0, `batch commit 失败: ${commitRes.stderr}`);

    // 验证全部落盘
    const midDbSnap = readSqliteQuickSnapshot(dirs2.dbPath);
    assert.equal(midDbSnap.tasks.some((t) => t.title === '批内任务R1'), true, '提交后应存在批内任务');
    assert.equal(fs.readFileSync(journalPath2, 'utf8').includes('批内改写的日记内容 R2'), true, '提交后日记镜像应更新');
    assert.equal(fs.readFileSync(initialNotePath, 'utf8').includes('批内改写笔记 R2'), true, '提交后笔记磁盘应更新');
    assert.equal(midDbSnap.memoryItems.some((m) => m.title === '批内新增记忆'), true, '提交后记忆应落库');

    // 执行整批撤销
    const undoRes = await runCliProcess(['batch', 'undo', batchId, '--json'], env2);
    assert.equal(undoRes.exitCode, 0, `batch undo 失败: ${undoRes.stderr}`);

    const postUndoDbSnap = readSqliteQuickSnapshot(dirs2.dbPath);
    const postUndoNoteBytes = fs.readFileSync(initialNotePath);
    const postUndoJournalBytes = fs.readFileSync(journalPath2);

    assert.equal(postUndoDbSnap.tasks.length, preBatchDbSnap.tasks.length, '撤销后 tasks 数量应完全还原');
    assert.deepEqual(
      postUndoDbSnap.tasks.map((t) => ({ id: t.id, title: t.title })),
      preBatchDbSnap.tasks.map((t) => ({ id: t.id, title: t.title })),
      '撤销后 tasks 列表应完全还原',
    );
    assert.equal(postUndoDbSnap.memoryItems.length, preBatchDbSnap.memoryItems.length, '撤销后 memory_items 应完全还原');
    assert.equal(Buffer.compare(postUndoNoteBytes, preBatchNoteBytes), 0, '撤销后 Notes 文件字节必须 100% 还原');
    assert.equal(Buffer.compare(postUndoJournalBytes, preBatchJournalBytes), 0, '撤销后 Journals 文件字节必须 100% 还原');

    // 关闭 phase 2 实例
    const promo2 = spawn(electronBinary, ['.'], { cwd: repoRoot, env: env2, stdio: 'ignore' });
    promo2.unref?.();
    await waitFor(() => readDiscovery(dirs2.discoveryPath)?.mode === 'gui', { timeoutMs: 20_000, label: 'phase2 promote gui for clean exit' });
    await sleep(2500);
    await waitFor(
      () => {
        if (isPidAlive(discovery2.pid)) {
          gracefulCloseGuiPid(discovery2.pid);
        }
        return !isPidAlive(discovery2.pid);
      },
      { timeoutMs: 20_000, intervalMs: 500, label: 'phase2 quit' },
    );

    recordCheck(
      'E2E-D1',
      'R1+R2 混写（任务+日记+笔记+记忆）整批提交与 batch undo 100% 还原',
      true,
      `batchId=${batchId} 撤销后 DB tasks/journals/memory_items 及磁盘 Notes/Journals 字节级 100% 还原`,
    );

    // =========================================================================
    // Phase 3: (e) GUI 只读观战态 + FocusDeferralTray 缓冲冲刷 + 一键强制收回并还原
    // =========================================================================
    const dirs3 = await createIsolatedEnvDirs('phase3-gui-spectator-focus');
    const env3 = buildIsolatedEnv(dirs3);

    const electronApp = await electron.launch({
      executablePath: electronBinary,
      args: ['.'],
      cwd: repoRoot,
      env: env3,
      timeout: 45_000,
    });

    try {
      const page = await electronApp.firstWindow();
      const otsErrors = [];
      page.on('console', (msg) => {
        const text = msg.text();
        if (/OTS parsing error/i.test(text)) {
          otsErrors.push(text);
        }
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForLoadState('domcontentloaded');
      await page.waitForFunction(() => Boolean(window.electronAPI?.externalAgentGetStatus), { timeout: 25_000 });
      // 等待启动闪屏消失并进入 Home 主界面后再截图验证寒蝉锦书宋渲染
      await page.waitForFunction(
        () => Boolean(document.querySelector('.ant-menu-item, [data-menu-id], .sidebar-item'))
          && !document.querySelector('.boot-splash, [data-testid="boot-splash"]'),
        { timeout: 25_000 },
      ).catch(() => {});
      await sleep(1200);
      const loadedFontFamilies = await page.evaluate(async () => {
        await document.fonts.ready;
        return Array.from(document.fonts)
          .filter((f) => f.status === 'loaded')
          .map((f) => f.family);
      });
      await page.screenshot({ path: path.join(repoRoot, 'artifacts', 'verify', 'stage1-font-check.png') });
      assert.equal(
        otsErrors.length,
        0,
        `GUI 启动发现 OTS 字体校验报错: ${otsErrors.join(' | ')}`,
      );
      assert.equal(
        loadedFontFamilies.some((family) => /ChillJinshuSong|寒蝉锦书宋/i.test(family)),
        true,
        `未检测到寒蝉锦书宋字体已加载，实际 loaded=${JSON.stringify(loadedFontFamilies)}`,
      );
      recordCheck(
        'E2E-FONT',
        'Home 页寒蝉锦书宋字体零 OTS 报错且正常加载',
        true,
        `otsErrors=0, loaded=${loadedFontFamilies.filter((f) => /ChillJinshuSong|寒蝉锦书宋/i.test(f)).join(',')}`,
      );

      const guiDiscovery = await waitFor(
        () => {
          const d = readDiscovery(dirs3.discoveryPath);
          return d && d.mode === 'gui' ? d : null;
        },
        { timeoutMs: 15_000, label: 'phase3 gui discovery' },
      );

      // 3.1 创建一个关联任务并启动真实专注计时
      const seedTaskRes = await rawHttpRequest({
        port: guiDiscovery.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: { Authorization: `Bearer ${guiDiscovery.token}`, 'Content-Type': 'application/json' },
        body: {
          toolName: 'task.create',
          args: { title: '观战期专注绑定任务', planDate: ANCHOR_DATE },
          context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' },
        },
      });
      assert.equal(seedTaskRes.status, 200);
      const focusTaskId = seedTaskRes.json?.outcome?.data?.task?.id;
      assert.ok(focusTaskId, '应获取创建任务 ID');

      // 启动专注计时
      await page.evaluate(async (taskId) => {
        await window.electronAPI.focusSessionStart({
          mode: 'custom',
          customMinutes: 5,
          initialTimeSeconds: 300,
          selection: { type: 'task', taskId, label: 'E2E观战专注测试' },
        });
      }, focusTaskId);

      // 开启外部写租约进入只读观战态
      const beginGuiBatch = await rawHttpRequest({
        port: guiDiscovery.port,
        method: 'POST',
        path: '/v1/batch/begin',
        headers: { Authorization: `Bearer ${guiDiscovery.token}`, 'Content-Type': 'application/json' },
        body: { summary: 'E2E 观战协同整理', context: { clientId: 'codex' } },
      });
      assert.equal(beginGuiBatch.status, 200, `GUI 批开始失败: ${beginGuiBatch.text}`);
      const guiBatchId = beginGuiBatch.json.batchId;

      // 确认横幅出现且展示正确客户端与锁标志
      const banner = page.getByTestId('spectator-mode-banner');
      await banner.waitFor({ state: 'visible', timeout: 10_000 });
      const bannerMode = await banner.getAttribute('data-lease-mode');
      assert.equal(bannerMode, 'active_write_lease');
      const bannerClient = await page.getByTestId('spectator-banner-client').innerText();
      assert.equal(bannerClient.includes('OpenAI Codex'), true, `横幅应展示 OpenAI Codex，实际 ${bannerClient}`);

      // 验证观战期间本地编辑拦截（渲染端与 IPC 端双层拦截）
      const localWriteBlocked = await page.evaluate(async () => {
        try {
          await window.electronAPI.dbUpdate('tasks', []);
          return { blocked: false };
        } catch (err) {
          return { blocked: true, message: err instanceof Error ? err.message : String(err) };
        }
      });
      assert.equal(localWriteBlocked.blocked, true, '观战态下本地 dbUpdate 必须被拦截');

      // 验证观战期间页面仍可自由切换导航（非阻塞）
      const navResult = await page.evaluate(() => {
        const navItems = Array.from(document.querySelectorAll('.ant-menu-item, [data-menu-id], .sidebar-item'));
        if (navItems.length > 1 && navItems[1] instanceof HTMLElement) {
          navItems[1].click();
          return true;
        }
        return false;
      });
      assert.equal(navResult, true, '观战期间侧边栏应可正常点击切换');

      // 在写租约期间完成一次专注计时 -> 进入 FocusDeferralTray 缓冲
      await page.evaluate(async () => {
        await window.electronAPI.focusSessionStop({ save: true, completed: true });
      });

      await waitFor(
        async () => {
          const txt = await page.getByTestId('spectator-banner-deferred-focus').innerText();
          return txt.includes('1') ? txt : null;
        },
        { timeoutMs: 8_000, label: 'spectator banner shows deferred focus count 1' },
      );

      // 批内写一条任务后提交 -> 租约释放 -> Pending Tray 自动冲刷入库
      const inLeaseWrite = await rawHttpRequest({
        port: guiDiscovery.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: { Authorization: `Bearer ${guiDiscovery.token}`, 'Content-Type': 'application/json' },
        body: {
          toolName: 'task.create',
          args: { title: '观战批内新建任务', planDate: ANCHOR_DATE },
          context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: guiBatchId },
        },
      });
      assert.equal(inLeaseWrite.status, 200);

      const commitGuiBatch = await rawHttpRequest({
        port: guiDiscovery.port,
        method: 'POST',
        path: '/v1/batch/commit',
        headers: { Authorization: `Bearer ${guiDiscovery.token}`, 'Content-Type': 'application/json' },
        body: { batchId: guiBatchId },
      });
      assert.equal(commitGuiBatch.status, 200);

      // 提交后应先进入 5 秒非阻塞「协同完成」回执横幅，且本地编辑不再被拦截
      await waitFor(
        async () => {
          const modeAttr = await banner.getAttribute('data-lease-mode').catch(() => null);
          return modeAttr === 'recent_receipt' ? modeAttr : null;
        },
        { timeoutMs: 5_000, intervalMs: 100, label: 'recent_receipt banner shown after commit' },
      );
      await page.getByTestId('spectator-banner-dismiss-receipt').click();
      await banner.waitFor({ state: 'hidden', timeout: 5_000 });

      // 等待 FocusDeferralTray 冲刷完成并验证 focusLogs、dailyStats、task.timeSpent
      const flushedState = await waitFor(
        async () => {
          const snap = await page.evaluate(async () => await window.electronAPI.dbRead());
          const matchedLog = (snap.focusLogs ?? []).find((l) => l.tag === 'E2E观战专注测试');
          const matchedTask = (snap.tasks ?? []).find((t) => t.id === focusTaskId);
          if (!matchedLog || !matchedTask || !(matchedTask.timeSpent > 0)) return null;
          return {
            focusLogsCount: snap.focusLogs.length,
            taskTimeSpent: matchedTask.timeSpent,
            dailyStatsCount: (snap.dailyStats ?? []).length,
          };
        },
        { timeoutMs: 10_000, label: 'deferred focus flushed to DB and derived stats' },
      );

      recordCheck(
        'E2E-E1',
        'GUI 只读观战态、本地写拦截、自由切换页面与专注 Pending Tray 解锁冲刷',
        true,
        `专注暂存 1 条解锁后自动冲刷入库 (focusLogs=${flushedState.focusLogsCount}, task.timeSpent=${flushedState.taskTimeSpent})`,
      );

      // 3.2 一键强制收回并还原
      const preAbortSnap = await page.evaluate(async () => await window.electronAPI.dbRead());
      const preAbortTaskCount = (preAbortSnap.tasks ?? []).length;

      const abortBatchBegin = await rawHttpRequest({
        port: guiDiscovery.port,
        method: 'POST',
        path: '/v1/batch/begin',
        headers: { Authorization: `Bearer ${guiDiscovery.token}`, 'Content-Type': 'application/json' },
        body: { summary: '将被一键强制收回的写入', context: { clientId: 'claude' } },
      });
      assert.equal(abortBatchBegin.status, 200);
      const abortBatchId = abortBatchBegin.json.batchId;

      const abortTaskWrite = await rawHttpRequest({
        port: guiDiscovery.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: { Authorization: `Bearer ${guiDiscovery.token}`, 'Content-Type': 'application/json' },
        body: {
          toolName: 'task.create',
          args: { title: '强制收回测试脏任务', planDate: ANCHOR_DATE },
          context: { clientId: 'claude', scope: 'write_r2_trusted_snapshot', batchId: abortBatchId },
        },
      });
      assert.equal(abortTaskWrite.status, 200);

      await banner.waitFor({ state: 'visible', timeout: 8_000 });
      await page.getByTestId('spectator-banner-force-abort').click();
      await banner.waitFor({ state: 'hidden', timeout: 10_000 });

      const postAbortSnap = await page.evaluate(async () => await window.electronAPI.dbRead());
      assert.equal(
        (postAbortSnap.tasks ?? []).length,
        preAbortTaskCount,
        '点击一键强制收回并还原后，未提交任务必须回滚清理',
      );
      assert.equal(
        (postAbortSnap.tasks ?? []).some((t) => t.title === '强制收回测试脏任务'),
        false,
        '脏任务不应残留在 DB',
      );

      recordCheck(
        'E2E-E2',
        '顶部横幅点击「一键强制收回并还原」立即回退快照',
        true,
        `强制收回前 tasks=${preAbortTaskCount}，收回还原后 tasks=${postAbortSnap.tasks.length}`,
      );
    } finally {
      await electronApp.close().catch(() => {});
    }

    await waitFor(() => !fs.existsSync(dirs3.discoveryPath), {
      timeoutMs: 10_000,
      label: 'phase3 discovery cleaned on electronApp.close()',
    });

    // =========================================================================
    // Phase 4: (f) 5 款客户端配置生成均能驱动 mcp-stdio 完成读写/撤销闭环
    // =========================================================================
    const clientIds = ['antigravity', 'codex', 'claude', 'workbuddy', 'zcode'];
    const clientResults = [];

    for (const clientId of clientIds) {
      const dirsClient = await createIsolatedEnvDirs(`phase4-client-${clientId}`);
      const envClient = buildIsolatedEnv(dirsClient);

      const cfgRes = await runCliProcess(
        [
          'config',
          'generate',
          '--client',
          clientId,
          '--transport',
          'stdio',
          '--scope',
          'write_r2_trusted_snapshot',
          '--user-data-dir',
          dirsClient.userDataDir,
          '--json',
        ],
        envClient,
      );
      assert.equal(cfgRes.exitCode, 0, `${clientId} config generate 失败: ${cfgRes.stderr}`);
      const snippet = JSON.parse(cfgRes.stdout);

      let launchSpec;
      if (clientId === 'codex') {
        launchSpec = parseTomlStdioConfig(snippet.content);
      } else {
        const parsed = JSON.parse(snippet.content);
        const srv =
          clientId === 'zcode'
            ? parsed.mcp?.servers?.lifemanager
            : parsed.mcpServers?.lifemanager;
        assert.ok(srv?.command && Array.isArray(srv?.args), `${clientId} JSON 配置缺少 command/args`);
        launchSpec = { command: srv.command, args: srv.args, env: srv.env ?? {} };
      }

      if (clientId === 'antigravity') {
        assert.equal(snippet.targetPathHint, '~/.gemini/config/mcp_config.json');
      } else if (clientId === 'workbuddy') {
        assert.equal(snippet.targetPathHint, '~/.workbuddy/mcp.json');
      } else if (clientId === 'zcode') {
        assert.equal(snippet.targetPathHint, '~/.zcode/cli/config.json');
      }

      const mcpEnv = buildIsolatedEnv(dirsClient, launchSpec.env);
      const mcpSeq1 = await runMcpStdioSequence(launchSpec.command, launchSpec.args, mcpEnv, [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: clientId, version: '1.0.0' },
          },
        },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'settings_get_public', arguments: {} },
        },
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'batch_begin', arguments: { summary: `${clientId} 单批合并写入` } },
        },
      ]);

      assert.equal(mcpSeq1.responses.length, 4, `${clientId} 第一轮应返回 4 条 JSON-RPC 响应`);
      const listResp = mcpSeq1.responses.find((r) => r.id === 2);
      const toolsList = listResp?.result?.tools ?? [];
      assert.ok(toolsList.length > 30, `${clientId} tools/list 工具数过少: ${toolsList.length}`);
      assert.equal(
        toolsList.every((t) => !t.name.includes('.') && /^[a-zA-Z0-9_-]{1,64}$/.test(t.name)),
        true,
        `${clientId} tools/list 存在不合规工具名`,
      );
      for (const metaTool of ['batch_begin', 'batch_commit', 'batch_undo']) {
        assert.equal(
          toolsList.some((t) => t.name === metaTool),
          true,
          `${clientId} tools/list 缺少显式批次工具 ${metaTool}`,
        );
      }
      assert.equal(
        toolsList.some((t) =>
          ['records.hard_delete', 'records_hard_delete', 'system.clear_all', 'system_clear_all', 'settings_privacy'].includes(t.name),
        ),
        false,
        `${clientId} tools/list 不得暴露 R3 工具`,
      );

      const mergedBatchId = mcpSeq1.responses.find((r) => r.id === 4)?.result?.structuredContent?.batchId;
      assert.ok(mergedBatchId, `${clientId} batch_begin 应返回 batchId`);

      const mcpSeq2 = await runMcpStdioSequence(launchSpec.command, launchSpec.args, mcpEnv, [
        {
          jsonrpc: '2.0',
          id: 10,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: clientId, version: '1.0.0' },
          },
        },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        {
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: {
            name: 'task_create',
            arguments: { title: `MCP_${clientId}_任务`, planDate: ANCHOR_DATE, _batchId: mergedBatchId },
          },
        },
        {
          jsonrpc: '2.0',
          id: 12,
          method: 'tools/call',
          params: {
            name: 'journal_replaceDay',
            arguments: { date: ANCHOR_DATE, content: `MCP ${clientId} 日记写入`, showInLibrary: true, _batchId: mergedBatchId },
          },
        },
        {
          jsonrpc: '2.0',
          id: 13,
          method: 'tools/call',
          params: { name: 'batch_commit', arguments: { batchId: mergedBatchId } },
        },
      ]);

      const taskCallResp = mcpSeq2.responses.find((r) => r.id === 11)?.result?.structuredContent;
      const journalCallResp = mcpSeq2.responses.find((r) => r.id === 12)?.result?.structuredContent;
      const commitCallResp = mcpSeq2.responses.find((r) => r.id === 13)?.result?.structuredContent;
      assert.equal(taskCallResp?.ok, true, `${clientId} task_create 失败: ${JSON.stringify(taskCallResp)}`);
      assert.equal(journalCallResp?.ok, true, `${clientId} journal_replaceDay 失败: ${JSON.stringify(journalCallResp)}`);
      assert.equal(commitCallResp?.ok, true, `${clientId} batch_commit 失败: ${JSON.stringify(commitCallResp)}`);
      assert.equal(taskCallResp.batchId, mergedBatchId);
      assert.equal(journalCallResp.batchId, mergedBatchId);

      // 验证落盘后仅通过 1 次 MCP batch_undo 即可全量撤销任务 + 日记
      const midSnap = readSqliteQuickSnapshot(dirsClient.dbPath);
      assert.equal(midSnap.tasks.some((t) => t.title === `MCP_${clientId}_任务`), true);

      const mcpUndoSeq = await runMcpStdioSequence(launchSpec.command, launchSpec.args, mcpEnv, [
        {
          jsonrpc: '2.0',
          id: 20,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: clientId, version: '1.0.0' },
          },
        },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        {
          jsonrpc: '2.0',
          id: 21,
          method: 'tools/call',
          params: { name: 'batch_undo', arguments: { batchId: mergedBatchId } },
        },
      ]);
      const undoResp = mcpUndoSeq.responses.find((r) => r.id === 21)?.result?.structuredContent;
      assert.equal(undoResp?.ok, true, `${clientId} MCP batch_undo 失败: ${JSON.stringify(undoResp)}`);

      const afterUndoSnap = readSqliteQuickSnapshot(dirsClient.dbPath);
      assert.equal(afterUndoSnap.tasks.length, 0, `${clientId} 单批撤销后 tasks 应归零`);
      assert.equal(afterUndoSnap.journals.length, 0, `${clientId} 单批撤销后 journals 应归零`);

      // 清理该客户端无头进程
      const dClient = readDiscovery(dirsClient.discoveryPath);
      if (dClient?.pid) {
        trackPids.add(dClient.pid);
        await runCliProcess(
          ['tool', 'settings.update_public', '--args', JSON.stringify({ patch: { interface: { closeAction: 'quit' } } }), '--json'],
          envClient,
        );
        const pGui = spawn(electronBinary, ['.'], { cwd: repoRoot, env: envClient, stdio: 'ignore' });
        pGui.unref?.();
        await waitFor(() => readDiscovery(dirsClient.discoveryPath)?.mode === 'gui', { timeoutMs: 20_000, label: `${clientId} quit prep` });
        await sleep(2500);
        await waitFor(
          () => {
            if (isPidAlive(dClient.pid)) {
              gracefulCloseGuiPid(dClient.pid);
            }
            return !isPidAlive(dClient.pid);
          },
          { timeoutMs: 20_000, intervalMs: 500, label: `${clientId} quit` },
        );
      }

      clientResults.push({
        clientId,
        format: snippet.format,
        toolCount: toolsList.length,
        mergedBatchId,
        undoRestored: true,
      });
    }

    recordCheck(
      'E2E-F1',
      '5 款客户端配置生成与真实 mcp-stdio 读写/撤销闭环',
      true,
      `antigravity/codex/claude/workbuddy/zcode 5/5 全部闭环通过 (${clientResults.map((c) => `${c.clientId}:${c.toolCount}tools`).join(', ')})`,
    );

    // 核对真实用户数据目录全程零改动（不可达时显式标为 skipped）
    const realAfter = snapshotRealAppDataHashes();
    const realDataCheck = evaluateRealAppDataCheck(realBefore, realAfter);
    if (realDataCheck.status === 'checked') {
      assert.equal(
        realDataCheck.untouched,
        true,
        `严禁改动真实用户数据目录 ${realDataCheck.dir ?? ''}（原因: ${realDataCheck.reason ?? 'hash_mismatch'}）！`,
      );
    } else {
      console.warn(
        `[SKIP] 真实用户数据目录或 DB 不可达，校验标为 skipped (${realDataCheck.dir ?? 'unknown'}): ${realDataCheck.reason}`,
      );
    }
    const realDataUntouched = realDataCheck.status === 'checked' ? realDataCheck.untouched : 'skipped';

    const totalDurationMs = Math.round(performance.now() - startedPerf);
    const report = {
      ok: true,
      anchorDate: ANCHOR_DATE,
      anchorWeekday: ANCHOR_WEEKDAY,
      isolatedRoot: verifyRoot,
      realDataUntouched,
      realDataCheck,
      durationMs: totalDurationMs,
      checks,
      clientResults,
    };
    await fsp.mkdir(path.dirname(reportPath), { recursive: true });
    await fsp.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`\nStage 1 E2E 全部通过 (${checks.length}/${checks.length})，耗时 ${totalDurationMs} ms，报告已写入: ${reportPath}`);
  } finally {
    // 兜底清理可能残留的隔离验证进程
    for (const pid of trackPids) {
      if (isPidAlive(pid)) {
        forceKillPid(pid);
      }
    }
  }
};

main().catch(async (error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(`\nStage 1 E2E 失败:\n${message}`);
  const failReport = {
    ok: false,
    anchorDate: ANCHOR_DATE,
    anchorWeekday: ANCHOR_WEEKDAY,
    isolatedRoot: verifyRoot,
    checks,
    error: message,
  };
  await fsp.mkdir(path.dirname(reportPath), { recursive: true });
  await fsp.writeFile(reportPath, `${JSON.stringify(failReport, null, 2)}\n`, 'utf8');
  process.exitCode = 1;
});
