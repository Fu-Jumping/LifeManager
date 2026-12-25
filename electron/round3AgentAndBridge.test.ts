// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridgeAuthManager } from './external/bridgeAuth';
import { createMcpHttpHandler } from './external/mcpServer';
import { createBatchUndoManager } from './external/batchUndoManager';
import { createExternalAuditStore } from './external/auditStore';
import { createExternalSnapshotService } from './external/snapshotService';
import { createWriteTools } from './ai/tools/writeTools';
import { createMemoryTools } from './ai/tools/memoryTools';
import { createReadTools } from './ai/tools/readTools';
import { executeAgentUndoToken } from './ai/tools/agentUndo';
import { extractAndPersistInlineMemories } from './ai/memory/inlineMemoryExtractor';
import { consolidateOfflineMemories } from './ai/memory/sleepTimeConsolidator';
import { createXmlToolTagStreamFilter } from './ai/xmlReactFallback';
import { createAgentMemoryRepository } from './storage/agentMemoryRepository';
import { SqliteStore } from './storage/sqliteStore';
import { normalizeStoredDBSnapshot } from './db';
import type { DBData, Task } from '../src/types';

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getVersion: () => '2.3.0',
  },
  BrowserWindow: {
    getAllWindows: () => [],
  },
  ipcMain: {
    handle: vi.fn(),
  },
}));

describe('Round 3 Slice B — AI privacy, undo, bridge auth, MCP SSE & XML filter', () => {
  const tempDirs: string[] = [];
  const makeTempDir = (prefix: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('R-01: disjoint or empty allowedGroups resolves to [] and denies all tool calls on MCP', async () => {
    const auth = createBridgeAuthManager({});
    const issued = auth.issueClientToken('codex', {
      scope: 'read',
      allowedGroups: ['notes'],
    });
    // Restrict client policy to a disjoint group after token issuance
    auth.updateClientPolicy('codex', { enabled: true, scope: 'read', allowedGroups: ['core'] });
    const verified = auth.authenticateRequest({ authorization: `Bearer ${issued.token}` });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.allowedGroups).toEqual([]);
    }

    const mcp = createMcpHttpHandler({
      executor: {
        executeTool: async () => ({ ok: true, toolName: 'tasks.list', riskLevel: 'R0', undoAvailable: false }),
        beginBatch: async () => ({ ok: true, batchId: 'b1' }),
        commitBatch: async () => ({ ok: true, batchId: 'b1' }),
        rollbackBatch: async () => ({ ok: true, batchId: 'b1' }),
        undoBatch: async () => ({ ok: true, batchId: 'b1' }),
        getStatus: () => ({} as any),
        forceAbortAndRestore: async () => ({ ok: true, batchId: 'b1' }),
        approveDeferredWrite: async () => ({ ok: true, batchId: 'b1' }),
      } as any,
      listToolDefinitions: () => [
        { name: 'context.get_daily_snapshot', description: 'snap', parameters: { type: 'object', properties: {} } },
      ],
    });
    const req = Object.assign(new EventEmitter(), {
      method: 'POST',
      url: '/mcp',
      headers: { 'content-type': 'application/json' },
      complete: true,
      resume: () => {},
    }) as unknown as IncomingMessage;
    let body = '';
    const res = Object.assign(new EventEmitter(), {
      writableEnded: false,
      destroyed: false,
      writeHead: () => res,
      setHeader: () => {},
      write: (chunk: string | Buffer) => { body += String(chunk); return true; },
      end: (chunk?: string | Buffer) => {
        if (chunk) body += String(chunk);
        (res as unknown as { writableEnded: boolean }).writableEnded = true;
      },
    }) as unknown as ServerResponse;

    const handlePromise = mcp.handleHttpRequest(req, res, {
      clientId: 'codex',
      scope: 'read',
      allowedGroups: [],
    });
    req.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
    req.emit('end');
    await handlePromise;
    const listedNames = (JSON.parse(body).result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(listedNames).not.toContain('context.get_daily_snapshot');
    mcp.close();
  });

  it('R-02 & R-09 & R-10: settings.update_public stores minimal patch undo; task/journal/semester undo restores full prior state', async () => {
    let db: DBData = normalizeStoredDBSnapshot({
      settings: {
        ai: { baseUrl: 'https://secret.example/v1', model: 'gpt-secret', enableStreaming: false, allowWellnessWrites: true },
        general: { exportPath: 'D:\\PrivateExports', username: 'sky' },
      } as any,
      tasks: [
        {
          id: 't1',
          title: 'Original',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: '2026-04-01',
          planDate: '2026-04-01',
          createdAt: '2026-04-01T00:00:00.000Z',
          updatedAt: '2026-04-01T00:00:00.000Z',
        },
      ],
      semesters: [
        { id: 'sem-1', name: 'Spring', startDate: '2026-03-01', totalWeeks: 16, isCurrent: true, createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z' },
      ],
      journals: {
        '2026-04-01': { date: '2026-04-01', lifeLog: 'Old log', mood: 'calm', starred: false, updatedAt: '2026-04-01T08:00:00.000Z' },
      },
    });
    const mutateDB = async <T>(mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T }): Promise<T> => {
      const draft = structuredClone(db);
      const out = mutator(draft);
      db = draft;
      return out.result;
    };
    const tools = createWriteTools({ getSnapshot: () => db, mutateDB, now: () => '2026-04-02T10:00:00.000Z' });
    const byName = (name: string) => tools.find((t) => t.definition.name === name)!;
    const ctx = { runId: 'r1', sessionId: 's1', nowIso: '2026-04-02T10:00:00.000Z', userInput: 'test', bypassHitlWithSnapshot: true };

    // R-02: settings.update_public undoToken must not leak ai.baseUrl or general.exportPath
    const settingsRes = await byName('settings.update_public').execute({ patch: { ai: { enableStreaming: true } } }, ctx);
    expect(settingsRes.kind).toBe('ok');
    if (settingsRes.kind === 'ok') {
      expect(settingsRes.undoToken).not.toContain('secret.example');
      expect(settingsRes.undoToken).not.toContain('PrivateExports');
      const undo = await executeAgentUndoToken({ undoToken: settingsRes.undoToken! }, { mutateDB });
      expect(undo.ok).toBe(true);
      expect(db.settings?.ai?.enableStreaming).toBe(false);
      expect(db.settings?.ai?.baseUrl).toBe('https://secret.example/v1');
    }

    // R-09: task.updateFields restores newly added field absence AND original startDate
    const taskRes = await byName('task.updateFields').execute({ taskId: 't1', changes: { planDate: '2026-04-05', description: 'Added desc' } }, ctx);
    expect(taskRes.kind).toBe('ok');
    if (taskRes.kind === 'ok') {
      expect((db.tasks[0] as Task).startDate).toBe('2026-04-05');
      expect((db.tasks[0] as Task).description).toBe('Added desc');
      await executeAgentUndoToken({ undoToken: taskRes.undoToken! }, { mutateDB });
      expect((db.tasks[0] as Task).startDate).toBe('2026-04-01');
      expect((db.tasks[0] as Task).description).toBeUndefined();
    }

    // R-10: semester.upsert restores previous isCurrent semester
    const semRes = await byName('semester.upsert').execute({ name: 'Fall', startDate: '2026-09-01', totalWeeks: 16, isCurrent: true }, ctx);
    expect(semRes.kind).toBe('ok');
    if (semRes.kind === 'ok') {
      expect(db.semesters?.find((s) => s.id === 'sem-1')?.isCurrent).toBe(false);
      await executeAgentUndoToken({ undoToken: semRes.undoToken! }, { mutateDB });
      expect(db.semesters).toHaveLength(1);
      expect(db.semesters?.[0]?.isCurrent).toBe(true);
    }

    // R-10: journal.appendDailySummary restores mood and starred
    const journalRes = await byName('journal.appendDailySummary').execute({ date: '2026-04-01', appendText: 'New note', mood: 'happy', starred: true }, ctx);
    expect(journalRes.kind).toBe('ok');
    if (journalRes.kind === 'ok') {
      await executeAgentUndoToken({ undoToken: journalRes.undoToken! }, { mutateDB });
      expect(db.journals['2026-04-01']?.lifeLog).toBe('Old log');
      expect(db.journals['2026-04-01']?.mood).toBe('calm');
      expect(db.journals['2026-04-01']?.starred).toBe(false);
    }

    // R-10: sleep.batch_upsert rejects duplicate dates
    const dupSleep = byName('sleep.batch_upsert').validateArgs!({
      records: [
        { date: '2026-04-01', bedTime: '23:00', wakeTime: '07:00' },
        { date: '2026-04-01', bedTime: '23:30', wakeTime: '07:30' },
      ],
    });
    expect(dupSleep.ok).toBe(false);
  });

  it('R-05, R-06 & R-12: memory privacy protections, audit table mapping, and oldest-first decay', async () => {
    const dir = makeTempDir('r3-mem-');
    const store = SqliteStore.open(path.join(dir, 'lifemanager.db'));
    try {
      const repo = createAgentMemoryRepository(store.getDatabase());
      const privMem = repo.addMemoryItem({
        id: 'priv-1',
        memoryType: 'semantic',
        domain: 'health',
        title: '私密记录',
        content: '仅本地可见',
        privacyLevel: 'local_only',
      });
      repo.upsertProfileField({
        fieldKey: 'secret_goal',
        category: 'goals',
        label: '私密目标',
        valueText: '初期公开值',
        actor: 'user',
        authority: 'user_locked',
      });
      // Upgrade field privacy to excluded_from_ai after initial audit row
      repo.upsertProfileField({
        fieldKey: 'secret_goal',
        category: 'goals',
        label: '私密目标',
        valueText: '机密目标值',
        privacyLevel: 'excluded_from_ai',
        actor: 'user',
        authority: 'user_locked',
      });

      const memTools = createMemoryTools({
        memoryRepo: repo,
        getSnapshot: () => store.data,
        isBarnumStatement: () => false,
      });
      const forgetTool = memTools.find((t) => t.definition.name === 'memory.forget')!;
      const forgetRes = await forgetTool.execute(
        { memoryId: privMem.id },
        { runId: 'r1', sessionId: 's1', nowIso: '2026-04-02T10:00:00.000Z', userInput: 'forget', bypassHitlWithSnapshot: true, externalClientId: 'codex' },
      );
      expect(forgetRes.kind).toBe('blocked');
      expect(repo.getMemoryItem(privMem.id)).not.toBeNull();

      // R-06: memory.audit_list filters upgraded private profile fields and maps user_profile -> user_profile_fields
      const readTools = createReadTools({ getSnapshot: () => store.data, memoryRepo: repo });
      const auditTool = readTools.find((t) => t.definition.name === 'memory.audit_list')!;
      const auditRes = await auditTool.execute(
        { targetTable: 'user_profile', limit: 20 },
        { runId: 'r1', sessionId: 's1', nowIso: '2026-04-02T10:00:00.000Z', userInput: 'audit' },
      );
      expect(auditRes.kind).toBe('ok');
      if (auditRes.kind === 'ok') {
        const items = (auditRes.data as { items: Array<{ targetId: string }> }).items;
        expect(items.some((e) => e.targetId === 'secret_goal')).toBe(false);
      }

      // R-12: inline memory extractor must skip local_only profile fields
      await extractAndPersistInlineMemories({
        memoryRepo: repo,
        userInput: '以后我每天晚上11点前睡觉',
        sessionId: 's1',
        messageId: 'm1',
        incognito: false,
        nowIso: '2026-04-02T10:00:00.000Z',
      });
      expect(repo.getMemoryItem(privMem.id)?.status).toBe('active');

      // R-12: sleepTimeConsolidator uses oldest-first decay candidates and skips excluded/local_only
      const oldStd = repo.addMemoryItem({
        id: 'old-std',
        memoryType: 'episodic',
        domain: 'study',
        title: '古老记忆',
        content: '很久以前的零碎记录',
        importance: 2,
        lastConfirmedAt: '2025-01-01T00:00:00.000Z',
        createdAt: '2025-01-01T00:00:00.000Z',
      });
      const oldExcl = repo.addMemoryItem({
        id: 'old-excl',
        memoryType: 'episodic',
        domain: 'study',
        title: '隐私古老记忆',
        content: '不应被归档',
        importance: 2,
        privacyLevel: 'excluded_from_ai',
        lastConfirmedAt: '2025-01-01T00:00:00.000Z',
        createdAt: '2025-01-01T00:00:00.000Z',
      });
      await consolidateOfflineMemories({
        memoryRepo: repo,
        dbData: store.data,
        nowIso: '2026-04-20T00:00:00.000Z',
        decayAfterDays: 30,
      });
      expect(repo.getMemoryItem(oldStd.id)?.status).toBe('archived');
      expect(repo.getMemoryItem(oldExcl.id)?.status).toBe('active');
    } finally {
      store.close();
    }
  });

  it('R-11: batchUndoManager fails UNDO_UNAVAILABLE if snapshot missing and an entry lacks undoToken', async () => {
    const dir = makeTempDir('r3-r11-');
    const auditStore = createExternalAuditStore({ getUserDataDir: () => dir });
    const snapshotService = createExternalSnapshotService({ getUserDataDir: () => dir });
    const manager = createBatchUndoManager({
      auditStore,
      snapshotService,
      mutateDB: async (mutator) => mutator(normalizeStoredDBSnapshot({})).result,
      getDBData: () => normalizeStoredDBSnapshot({}),
    });
    await manager.beginBatch({
      batchId: 'b-notoken',
      clientId: 'codex',
      scope: 'write_r1',
      summary: 'mixed',
      skipSnapshot: true,
    } as any);
    await manager.recordMutation('b-notoken', {
      toolName: 'notes.write',
      riskLevel: 'R1',
      summary: 'wrote note',
      executedAt: '2026-04-01T00:00:00.000Z',
    });
    await manager.commitBatch('b-notoken');
    // Remove snapshot dir if created
    fs.rmSync(path.join(dir, 'bridge-undo'), { recursive: true, force: true });
    const undoRes = await manager.undoBatch('b-notoken');
    expect(undoRes.ok).toBe(false);
    expect(undoRes.errorCode).toBe('UNDO_UNAVAILABLE');
  });

  it('R-15: streaming XML filter preserves trailing "<" split across chunks before "/tool_call>"', () => {
    let emitted = '';
    const filter = createXmlToolTagStreamFilter((chunk) => {
      emitted += chunk;
    });
    filter.push('前半段<tool_call>{"name":"x"}<');
    filter.push('/tool_call>后半段');
    filter.flush();
    expect(emitted).toBe('前半段后半段');
  });
});
