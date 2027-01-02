// Stage 1 外部桌面 AI 智能体 20 轮并发读写、整批撤销与心跳超时回收压测脚本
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

const ANCHOR_DATE = '2026-12-18';
const ANCHOR_WEEKDAY = '周五';
const TOTAL_ROUNDS = 20;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');
const require = createRequire(import.meta.url);
const electronBinary = String(require('electron'));
const Database = require('better-sqlite3');

const verifyRoot = path.join(repoRoot, 'artifacts', 'verify', 'stage1-stress');
const reportPath = path.join(repoRoot, 'artifacts', 'verify', 'stage1-stress-report.json');
const cliBinPath = path.join(repoRoot, 'bin', 'lm.mjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const md5OfFileIfExists = (filePath) => {
  if (!fs.existsSync(filePath)) return null;
  return createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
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

const terminateProcessTree = (pid, { force = false } = {}) => {
  if (!isPidAlive(pid)) return;
  try {
    if (process.platform === 'win32') {
      const args = force ? ['/PID', String(pid), '/T', '/F'] : ['/PID', String(pid)];
      execFileSync('taskkill', args, { stdio: 'ignore' });
    } else {
      process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
    }
  } catch {
    // ignore
  }
};

const waitFor = async (predicate, { timeoutMs = 40_000, intervalMs = 200, label = 'condition' } = {}) => {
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

const createIsolatedDirs = async () => {
  await fsp.rm(verifyRoot, { recursive: true, force: true });
  const userDataDir = path.join(verifyRoot, 'userData');
  const journalRoot = path.join(verifyRoot, 'Journals');
  const notesRoot = path.join(userDataDir, 'Documents', 'LifeManager', 'Notes');
  const appDataDir = path.join(verifyRoot, 'appData');
  const appDataLmDir = path.join(appDataDir, 'lifemanager');

  await fsp.mkdir(userDataDir, { recursive: true });
  await fsp.mkdir(journalRoot, { recursive: true });
  await fsp.mkdir(notesRoot, { recursive: true });
  await fsp.mkdir(appDataLmDir, { recursive: true });

  const cfgPayload = JSON.stringify({ notesRootPath: notesRoot, version: 1 }, null, 2);
  await fsp.writeFile(path.join(userDataDir, 'config.json'), cfgPayload, 'utf8');
  await fsp.writeFile(path.join(appDataLmDir, 'config.json'), cfgPayload, 'utf8');

  return {
    userDataDir,
    journalRoot,
    notesRoot,
    appDataDir,
    discoveryPath: path.join(userDataDir, 'bridge-discovery.json'),
    dbPath: path.join(userDataDir, 'lifemanager.db'),
  };
};

const buildIsolatedEnv = (dirs) => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  env.LM_USER_DATA_DIR = dirs.userDataDir;
  env.LM_JOURNAL_ROOT = dirs.journalRoot;
  env.APPDATA = dirs.appDataDir;
  env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';
  return env;
};

const runCli = (args, env, timeoutMs = 25_000) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliBinPath, ...args], {
      cwd: repoRoot,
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
      reject(new Error(`CLI 超时: ${args.join(' ')}`));
    }, timeoutMs);
    child.stdout.on('data', (c) => { stdout += String(c); });
    child.stderr.on('data', (c) => { stderr += String(c); });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ exitCode: code ?? 1, stdout, stderr }); });
  });

const httpJson = ({ port, token, method = 'GET', path: reqPath, body, clientId = 'codex', scope = 'write_r2_trusted_snapshot' }) =>
  new Promise((resolve, reject) => {
    const headers = {
      Authorization: `Bearer ${token}`,
      'X-LM-Client-Id': clientId,
      'X-LM-Scope': scope,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const req = http.request(
      { host: '127.0.0.1', port, method, path: reqPath, headers },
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
          resolve({ status: res.statusCode ?? 0, text, json });
        });
      },
    );
    req.on('error', reject);
    if (body !== undefined) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });

const pad2 = (n) => String(n).padStart(2, '0');
const roundJournalDate = (roundNum) => `2026-11-${pad2(roundNum)}`;

const main = async () => {
  const startPerf = performance.now();
  const realBefore = snapshotRealAppDataHashes();
  const dirs = await createIsolatedDirs();
  const env = buildIsolatedEnv(dirs);

  let bridgePid = null;

  try {
    // 1. 拉起隔离 --headless-bridge
    const initRes = await runCli(['status', '--json'], env);
    assert.equal(initRes.exitCode, 0, `拉起压测无头桥接失败: ${initRes.stderr}`);
    const discovery = JSON.parse(fs.readFileSync(dirs.discoveryPath, 'utf8'));
    bridgePid = discovery.pid;
    const { port, token } = discovery;

    await httpJson({
      port,
      token,
      method: 'POST',
      path: '/v1/tools/call',
      body: {
        toolName: 'settings.update_public',
        args: { patch: { interface: { closeAction: 'quit' } } },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' },
      },
    });

    const roundSummaries = [];
    const expectedCommittedRounds = new Set();
    const expectedUndoneRounds = new Set();
    let concurrentReadsTotal = 0;
    let contentionRejectedCount = 0;

    // 2. 执行 20 轮高频并发读 + 写租约 + 批写 + 整批撤销 + 抢占冲突
    for (let round = 1; round <= TOTAL_ROUNDS; round += 1) {
      const targetDate = roundJournalDate(round);
      const taskTitle = `StressRound_${pad2(round)}_Task`;
      const noteRelPath = `stress-round-${pad2(round)}.md`;
      const noteKeyword = `StressNoteToken_${pad2(round)}`;
      const journalContent = `## 压测记录\n第 ${round} 轮压力日记 ${targetDate}（基准 ${ANCHOR_DATE} ${ANCHOR_WEEKDAY}）`;

      // 并发 4 路只读请求
      const readBurstPromise = Promise.all([
        httpJson({
          port,
          token,
          method: 'POST',
          path: '/v1/tools/call',
          body: { toolName: 'context.get_daily_snapshot', args: { date: ANCHOR_DATE }, context: { clientId: 'antigravity', scope: 'read' } },
        }),
        httpJson({
          port,
          token,
          method: 'POST',
          path: '/v1/tools/call',
          body: { toolName: 'records.query', args: { collection: 'tasks', limit: 20 }, context: { clientId: 'claude', scope: 'read' } },
        }),
        httpJson({
          port,
          token,
          method: 'POST',
          path: '/v1/tools/call',
          body: { toolName: 'notes.search', args: { query: 'StressNoteToken', limit: 20 }, context: { clientId: 'workbuddy', scope: 'read' } },
        }),
        httpJson({
          port,
          token,
          method: 'POST',
          path: '/v1/tools/call',
          body: { toolName: 'settings.get_public', args: {}, context: { clientId: 'zcode', scope: 'read' } },
        }),
      ]);

      // 写租约 + 批写
      const beginRes = await httpJson({
        port,
        token,
        method: 'POST',
        path: '/v1/batch/begin',
        body: { summary: `压测第 ${round} 轮`, context: { clientId: 'codex' } },
      });
      assert.equal(beginRes.status, 200, `第 ${round} 轮 begin 失败: ${beginRes.text}`);
      const batchId = beginRes.json.batchId;

      // 在第 4、10、16 轮制造写租约抢占冲突
      if (round === 4 || round === 10 || round === 16) {
        const competing = await httpJson({
          port,
          token,
          method: 'POST',
          path: '/v1/batch/begin',
          clientId: 'claude',
          body: { summary: '并发冲突测试', context: { clientId: 'claude' } },
        });
        assert.equal(competing.json?.ok, false, `第 ${round} 轮写租约抢占必须被拒绝`);
        assert.equal(competing.json?.errorCode, 'LEASE_BUSY');
        assert.equal(competing.status === 409 || competing.status === 200, true, `第 ${round} 轮写租约抢占 HTTP 状态异常: ${competing.status}`);
        contentionRejectedCount += 1;
      }

      const w1 = await httpJson({
        port,
        token,
        method: 'POST',
        path: '/v1/tools/call',
        body: {
          toolName: 'task.create',
          args: { title: taskTitle, planDate: ANCHOR_DATE },
          context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId },
        },
      });
      assert.equal(w1.status, 200, `第 ${round} 轮 task.create 失败: ${w1.text}`);

      const w2 = await httpJson({
        port,
        token,
        method: 'POST',
        path: '/v1/tools/call',
        body: {
          toolName: 'journal.replaceDay',
          args: { date: targetDate, content: journalContent, showInLibrary: true },
          context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId },
        },
      });
      assert.equal(w2.status, 200, `第 ${round} 轮 journal.replaceDay 失败: ${w2.text}`);

      const w3 = await httpJson({
        port,
        token,
        method: 'POST',
        path: '/v1/tools/call',
        body: {
          toolName: 'notes.create_note',
          args: { relativePath: noteRelPath, content: `# ${noteKeyword}\n第 ${round} 轮笔记正文\n` },
          context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId },
        },
      });
      assert.equal(w3.status, 200, `第 ${round} 轮 notes.create_note 失败: ${w3.text}`);

      const commitRes = await httpJson({
        port,
        token,
        method: 'POST',
        path: '/v1/batch/commit',
        body: { batchId },
      });
      assert.equal(commitRes.status, 200, `第 ${round} 轮 commit 失败: ${commitRes.text}`);

      const readResults = await readBurstPromise;
      for (const rr of readResults) {
        assert.equal(rr.status, 200, `第 ${round} 轮并发只读失败: ${rr.text}`);
        concurrentReadsTotal += 1;
      }

      const shouldUndo = round % 3 === 0;
      if (shouldUndo) {
        const undoRes = await httpJson({
          port,
          token,
          method: 'POST',
          path: '/v1/batch/undo',
          body: { batchId },
        });
        assert.equal(undoRes.status, 200, `第 ${round} 轮 undo 失败: ${undoRes.text}`);
        expectedUndoneRounds.add(round);
      } else {
        expectedCommittedRounds.add(round);
      }

      roundSummaries.push({
        round,
        batchId,
        targetDate,
        undone: shouldUndo,
      });
      console.log(`[Round ${pad2(round)}/${TOTAL_ROUNDS}] batchId=${batchId} undone=${shouldUndo}`);
    }

    // 3. 心跳超时自动回收压测（真实等待 DEFAULT_HEARTBEAT_TTL_MS = 30s 看门狗触发）
    console.log('[Heartbeat TTL] 开启脏批次并不发送心跳，等待 30s 心跳超时自动收回与快照回滚...');
    const ttlBegin = await httpJson({
      port,
      token,
      method: 'POST',
      path: '/v1/batch/begin',
      body: { summary: '心跳超时回收测试批次', context: { clientId: 'workbuddy' } },
    });
    assert.equal(ttlBegin.status, 200);
    const ttlBatchId = ttlBegin.json.batchId;

    const ttlWrite = await httpJson({
      port,
      token,
      method: 'POST',
      path: '/v1/tools/call',
      body: {
        toolName: 'task.create',
        args: { title: 'HeartbeatTimeoutDirtyTask', planDate: ANCHOR_DATE },
        context: { clientId: 'workbuddy', scope: 'write_r2_trusted_snapshot', batchId: ttlBatchId },
      },
    });
    assert.equal(ttlWrite.status, 200);

    const reclaimedStatus = await waitFor(
      async () => {
        const st = await httpJson({ port, token, method: 'GET', path: '/v1/status' });
        if (st.status === 200 && st.json?.leaseState?.mode === 'idle') {
          return st.json;
        }
        return null;
      },
      { timeoutMs: 42_000, intervalMs: 1_000, label: 'heartbeat timeout lease reclamation' },
    );
    assert.equal(reclaimedStatus.leaseState.mode, 'idle');

    // 4. 优雅退出以落盘刷新并检查完整性
    const promo = spawn(electronBinary, ['.'], { cwd: repoRoot, env, stdio: 'ignore' });
    promo.unref?.();
    await waitFor(
      async () => {
        const st = await httpJson({ port, token, method: 'GET', path: '/v1/status' });
        return st.status === 200 && st.json?.mode === 'gui';
      },
      { timeoutMs: 20_000, label: 'promote stress instance for clean close' },
    );
    await sleep(2500);
    await waitFor(
      () => {
        if (isPidAlive(bridgePid)) {
          terminateProcessTree(bridgePid);
        }
        return !isPidAlive(bridgePid);
      },
      { timeoutMs: 20_000, intervalMs: 500, label: 'stress process exit' },
    );

    // 5. 校验 SQLite 完整性、零 .corrupt-* 文件、fts_records / fts_notes / Journals/*.md 100% 一致
    const corruptFiles = fs
      .readdirSync(dirs.userDataDir)
      .filter((name) => name.includes('.corrupt-'));
    assert.equal(corruptFiles.length, 0, `不得产生任何 .corrupt-* 文件，实际: ${corruptFiles.join(', ')}`);

    const db = new Database(dirs.dbPath, { readonly: true });
    let quickCheck = '';
    let tasks = [];
    let journals = [];
    let ftsRecords = [];
    let ftsNotes = [];
    try {
      quickCheck = db.pragma('quick_check', { simple: true });
      tasks = db.prepare('SELECT payload FROM tasks').all().map((r) => JSON.parse(r.payload));
      journals = db.prepare('SELECT payload FROM journals').all().map((r) => JSON.parse(r.payload));
      ftsRecords = db.prepare('SELECT record_key, source_type, record_date, title, segmented_text FROM fts_records').all();
      ftsNotes = db.prepare('SELECT note_path, title, segmented_text FROM fts_notes').all();
    } finally {
      db.close();
    }

    assert.equal(quickCheck, 'ok', `PRAGMA quick_check 必须为 ok，实际 ${quickCheck}`);
    assert.equal(
      tasks.some((t) => t.title === 'HeartbeatTimeoutDirtyTask'),
      false,
      '心跳超时收回后脏任务必须被回滚清除',
    );
    const stressJournals = journals.filter((j) => String(j.date ?? '').startsWith('2026-11-'));
    assert.equal(tasks.length, expectedCommittedRounds.size, `最终任务数应为 ${expectedCommittedRounds.size}，实际 ${tasks.length}`);
    assert.equal(stressJournals.length, expectedCommittedRounds.size, `最终压测日记数应为 ${expectedCommittedRounds.size}，实际 ${stressJournals.length}`);

    for (const r of expectedCommittedRounds) {
      const targetDate = roundJournalDate(r);
      const taskTitle = `StressRound_${pad2(r)}_Task`;
      const noteRelPath = `stress-round-${pad2(r)}.md`;
      const noteDiskPath = path.join(dirs.notesRoot, noteRelPath);
      const journalDiskPath = path.join(dirs.journalRoot, '2026', '2026-11', `${targetDate}.md`);

      assert.equal(tasks.some((t) => t.title === taskTitle), true, `已提交轮次 ${r} 任务应存在`);
      assert.equal(fs.existsSync(journalDiskPath), true, `已提交轮次 ${r} 日记镜像应存在`);
      assert.equal(fs.existsSync(noteDiskPath), true, `已提交轮次 ${r} 笔记磁盘应存在`);
      assert.equal(
        ftsRecords.some((row) => String(row.title ?? '').replace(/\s+/g, '').includes(taskTitle)),
        true,
        `fts_records 应包含轮次 ${r} 任务`,
      );
      assert.equal(
        ftsRecords.some((row) => String(row.segmented_text ?? '').replace(/\s+/g, '').includes(`第${r}轮压力日记`)),
        true,
        `fts_records 应包含轮次 ${r} 日记`,
      );
      assert.equal(
        ftsNotes.some((row) => row.note_path === noteRelPath),
        true,
        `fts_notes 应包含轮次 ${r} 笔记`,
      );
    }

    for (const r of expectedUndoneRounds) {
      const targetDate = roundJournalDate(r);
      const taskTitle = `StressRound_${pad2(r)}_Task`;
      const noteRelPath = `stress-round-${pad2(r)}.md`;
      const noteDiskPath = path.join(dirs.notesRoot, noteRelPath);
      const journalDiskPath = path.join(dirs.journalRoot, '2026', '2026-11', `${targetDate}.md`);

      assert.equal(tasks.some((t) => t.title === taskTitle), false, `已撤销轮次 ${r} 任务不应存在`);
      assert.equal(fs.existsSync(journalDiskPath), false, `已撤销轮次 ${r} 日记镜像不应存在`);
      assert.equal(fs.existsSync(noteDiskPath), false, `已撤销轮次 ${r} 笔记磁盘不应存在`);
      assert.equal(
        ftsNotes.some((row) => row.note_path === noteRelPath),
        false,
        `fts_notes 不应包含已撤销轮次 ${r} 笔记`,
      );
    }

    const realAfter = snapshotRealAppDataHashes();
    const realDataCheck = evaluateRealAppDataCheck(realBefore, realAfter);
    if (realDataCheck.status === 'checked') {
      assert.equal(
        realDataCheck.untouched,
        true,
        `严禁触碰真实用户数据目录 ${realDataCheck.dir ?? ''}（原因: ${realDataCheck.reason ?? 'hash_mismatch'}）`,
      );
    } else {
      console.warn(
        `[SKIP] 真实用户数据目录或 DB 不可达，校验标为 skipped (${realDataCheck.dir ?? 'unknown'}): ${realDataCheck.reason}`,
      );
    }
    const realDataUntouched = realDataCheck.status === 'checked' ? realDataCheck.untouched : 'skipped';

    const durationMs = Math.round(performance.now() - startPerf);
    const report = {
      ok: true,
      anchorDate: ANCHOR_DATE,
      anchorWeekday: ANCHOR_WEEKDAY,
      isolatedDirs: dirs,
      realDataUntouched,
      realDataCheck,
      totalRounds: TOTAL_ROUNDS,
      committedRounds: expectedCommittedRounds.size,
      undoneRounds: expectedUndoneRounds.size,
      concurrentReadsTotal,
      contentionRejectedCount,
      heartbeatTimeoutReclaimed: true,
      pragmaQuickCheck: quickCheck,
      corruptFileCount: corruptFiles.length,
      finalCounts: {
        tasks: tasks.length,
        journals: journals.length,
        ftsRecords: ftsRecords.length,
        ftsNotes: ftsNotes.length,
      },
      durationMs,
      roundSummaries,
    };

    await fsp.mkdir(path.dirname(reportPath), { recursive: true });
    await fsp.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(
      `\nStage 1 20 轮压测全部通过! quick_check=${quickCheck}, corrupt=0, committed=${expectedCommittedRounds.size}, undone=${expectedUndoneRounds.size}, reads=${concurrentReadsTotal}, heartbeatReclaimed=true, 耗时 ${durationMs} ms`,
    );
  } finally {
    if (bridgePid && isPidAlive(bridgePid)) {
      terminateProcessTree(bridgePid, { force: true });
    }
  }
};

main().catch(async (error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(`\nStage 1 压测失败:\n${message}`);
  const failReport = {
    ok: false,
    anchorDate: ANCHOR_DATE,
    anchorWeekday: ANCHOR_WEEKDAY,
    isolatedRoot: verifyRoot,
    error: message,
  };
  await fsp.mkdir(path.dirname(reportPath), { recursive: true });
  await fsp.writeFile(reportPath, `${JSON.stringify(failReport, null, 2)}\n`, 'utf8');
  process.exitCode = 1;
});
