import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import type { AgentPendingActionDraft, Habit, DietRecord } from '@/shared/desktopCore';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { applyGuardedProfileMutation, consolidateMemories } from '../memoryEngine';
import { createMobileAgentRuntime } from '../mobileAgentRuntime';
import { applyModifiedArgs, computeIdempotencyKey } from '../riskPolicyAndOcc';
import { callOpenAiCompatibleStep, parseSseTextBuffer } from '../sseClient';
import { createMobileToolRegistry } from '../toolRegistry';
import { createMonotonicClock } from '../toolTypes';
import { createUndoEngine, type NotesTrashEntry } from '../undoEngine';

const FIXED_ISO = `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`;

const createHarness = (seedDemoData = false) => {
  const driver = createInMemorySqlDriver();
  const notesFs = createNotesFilesystem({
    backend: createInMemoryNotesBackend(),
    anchorDate: MOBILE_ANCHOR_DATE,
  });
  const secretStore = createMobileSecretStore({ backend: createInMemorySecretBackend() });
  const adapter = createSqlitePlatformAdapter({
    driver,
    notesFs,
    secretStore,
    anchorDate: MOBILE_ANCHOR_DATE,
    seedDemoData,
    now: () => FIXED_ISO,
  });
  return { adapter, secretStore, notesFs };
};

const makeToolCtx = async (
  adapter: ReturnType<typeof createHarness>['adapter'],
  undoEngine: ReturnType<typeof createUndoEngine>,
  notesTrash = new Map<string, NotesTrashEntry>(),
  nowIso = FIXED_ISO,
) => {
  const settings = await adapter.getInternals().collections.getSettings();
  return {
    internals: adapter.getInternals(),
    undoEngine,
    liveFocus: {
      status: 'idle' as const,
      mode: 'pomodoro' as const,
      taskId: null,
      label: '专注计时',
      durationMinutes: 25,
      elapsedSeconds: 0,
      idlePreviewMinutes: 25,
      floatingVisible: false,
      startedAt: null,
      updatedAt: nowIso,
    },
    notesTrash,
    chatHistory: [],
    nowIso,
    logicalToday: MOBILE_ANCHOR_DATE,
    sessionId: 'r3-session',
    runId: 'r3-run',
    toolCallId: 'r3-tc',
    settings,
    loadedExtraDomains: new Set<string>(),
  };
};

describe('Round-3 audit regressions (R3-A01..R3-A08)', () => {
  it('R3-A01: redacts restricted, hard-forgotten, and credential audit logs and blocks memory.audit_list in incognito', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const { aiMemory } = internals;
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    // 1. Live standard memory (should remain visible)
    const normalMem = await aiMemory.addMemoryItem({
      memoryType: 'episodic',
      domain: 'study',
      title: '图书馆学习',
      content: '每天早上 9 点在图书馆自习 2 小时',
      segmentedText: '图书馆 自习',
      tags: [],
      validFrom: MOBILE_ANCHOR_DATE,
      validTo: null,
      createdAt: FIXED_ISO,
      status: 'active',
      importance: 6,
      confidence: 0.9,
      evidenceCount: 1,
      lastAccessedAt: FIXED_ISO,
      lastConfirmedAt: FIXED_ISO,
      pinned: false,
      authority: 'ai_inferred',
      privacyLevel: 'standard',
      provenance: [],
      actor: 'ai',
      reason: 'normal_insert',
    });

    // 2. Live local_only profile field (all its audit rows must be redacted)
    await aiMemory.upsertProfileField({
      fieldKey: 'private_note',
      category: '隐私',
      label: '私密偏好',
      valueText: '仅本地可见的安排',
      actor: 'user',
      authority: 'user_edited',
      privacyLevel: 'local_only',
      reason: 'user_private_setting',
      nowIso: FIXED_ISO,
    });

    // 3. Memory downgraded from excluded_from_ai (historical JSON mentions excluded_from_ai)
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'mem-hist-excl',
      action: 'update',
      actor: 'user',
      beforeJson: JSON.stringify({ privacyLevel: 'excluded_from_ai', content: '私密记录' }),
      afterJson: JSON.stringify({ privacyLevel: 'standard', content: '公开' }),
      reason: 'changed',
      createdAt: FIXED_ISO,
    });
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'mem-hist-excl',
      action: 'update',
      actor: 'user',
      beforeJson: JSON.stringify({ title: '后续无隐私字段记录' }),
      afterJson: JSON.stringify({ title: '同样应被脱敏' }),
      reason: 'follow_up',
      createdAt: FIXED_ISO,
    });

    // 4. Hard-forgotten memory (all rows for target must be redacted)
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'mem-hard-gone',
      action: 'insert',
      actor: 'ai',
      beforeJson: null,
      afterJson: JSON.stringify({ title: '已硬删记忆' }),
      reason: 'created',
      createdAt: FIXED_ISO,
    });
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'mem-hard-gone',
      action: 'hard_forget',
      actor: 'user',
      beforeJson: JSON.stringify({ title: '已硬删记忆' }),
      afterJson: null,
      reason: 'forget_forever',
      createdAt: FIXED_ISO,
    });

    // 5. Credential in reason/json (all rows for target must be redacted)
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'mem-cred',
      action: 'insert',
      actor: 'ai',
      beforeJson: null,
      afterJson: JSON.stringify({ title: '普通标题' }),
      reason: 'contains sk-abcdefghijklmnop123456',
      createdAt: FIXED_ISO,
    });
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'mem-cred',
      action: 'update',
      actor: 'ai',
      beforeJson: null,
      afterJson: JSON.stringify({ title: '同目标后续条目' }),
      reason: 'clean_reason',
      createdAt: FIXED_ISO,
    });

    // 6. Test privacy_level snake_case inside JSON
    await aiMemory.appendAuditLog({
      targetTable: 'user_profile_fields',
      targetId: 'snake_private',
      action: 'update',
      actor: 'user',
      beforeJson: JSON.stringify({ privacy_level: 'restricted_custom' }),
      afterJson: null,
      reason: 'snake_case_privacy',
      createdAt: FIXED_ISO,
    });

    const auditRes = await registry.getTool('memory.audit_list')!.execute({ limit: 50 }, ctx);
    expect(auditRes.kind).toBe('ok');
    if (auditRes.kind === 'ok') {
      const logs = auditRes.data.logs as Array<{ targetId: string }>;
      const ids = new Set(logs.map((l) => l.targetId));
      expect(ids.has(normalMem.id)).toBe(true);
      expect(ids.has('private_note')).toBe(false);
      expect(ids.has('mem-hist-excl')).toBe(false);
      expect(ids.has('mem-hard-gone')).toBe(false);
      expect(ids.has('mem-cred')).toBe(false);
      expect(ids.has('snake_private')).toBe(false);
    }

    // Incognito blocks memory.audit_list in runTurn
    await secretStore.saveApiKey('sk-test-r3-1234567890abcdef');
    let callIdx = 0;
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async () => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Response(
            JSON.stringify({
              choices: [{
                finish_reason: 'tool_calls',
                message: {
                  content: '',
                  tool_calls: [{
                    id: 'tc-audit-incog',
                    type: 'function',
                    function: { name: 'memory__audit_list', arguments: JSON.stringify({ limit: 10 }) },
                  }],
                },
              }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '已拦截' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    const incogRun = await runtime.runTurn({
      sessionId: 'incog-r3-a01',
      input: '查审计日志',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
      incognito: true,
    });
    expect(incogRun.toolTrace[0]?.errorCode).toBe('incognito_blocked');
  });

  it('R3-A02: blocks AI reads/writes on non-standard privacy profiles and memories, skips them in consolidateMemories, and blocks memory.forget in incognito', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const { aiMemory } = internals;
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    await aiMemory.upsertProfileField({
      fieldKey: 'secret_schedule',
      category: '私密',
      label: '私密日程',
      valueText: '每周三 18:00 体检',
      actor: 'user',
      authority: 'user_locked',
      privacyLevel: 'local_only',
      nowIso: FIXED_ISO,
    });

    const profileBlock = await applyGuardedProfileMutation(aiMemory, {
      fieldKey: 'secret_schedule',
      category: '私密',
      label: '私密日程',
      proposedValue: '每周四 19:00 跑步 30 分钟',
      rationale: '测试拦截',
      evidenceRefs: [],
      actor: 'ai',
      nowIso: FIXED_ISO,
    });
    expect(profileBlock.kind).toBe('blocked');
    if (profileBlock.kind === 'blocked') {
      expect(profileBlock.code).toBe('privacy_restricted');
    }
    expect(await aiMemory.listProfileProposals('pending')).toHaveLength(0);

    // Non-standard memory skipped in consolidateMemories + blocked in memory.update & memory.forget
    for (const day of ['2027-01-01', '2027-01-02', '2027-01-03']) {
      await aiMemory.addMemoryItem({
        memoryType: 'episodic',
        domain: 'health',
        title: '私密睡眠习惯',
        content: '每晚 23:00 喝温牛奶并休息 30 分钟',
        segmentedText: '睡眠 温牛奶',
        tags: ['slot:priv_sleep'],
        validFrom: day,
        validTo: null,
        createdAt: FIXED_ISO,
        status: 'active',
        importance: 7,
        confidence: 0.9,
        evidenceCount: 1,
        lastAccessedAt: FIXED_ISO,
        lastConfirmedAt: FIXED_ISO,
        pinned: false,
        authority: 'user_edited',
        privacyLevel: 'excluded_from_ai',
        provenance: [],
        actor: 'user',
      });
    }
    const existingPrivateSem = await aiMemory.addMemoryItem({
      memoryType: 'semantic',
      domain: 'health',
      title: '私密睡眠习惯',
      content: '每晚 23:30 睡觉',
      segmentedText: '睡眠',
      tags: ['slot:priv_sleep'],
      validFrom: '2026-12-20',
      validTo: null,
      createdAt: FIXED_ISO,
      status: 'active',
      importance: 7,
      confidence: 0.9,
      evidenceCount: 3,
      lastAccessedAt: FIXED_ISO,
      lastConfirmedAt: FIXED_ISO,
      pinned: false,
      authority: 'user_edited',
      privacyLevel: 'local_only',
      provenance: [],
      actor: 'user',
    });

    const consol = await consolidateMemories(aiMemory, FIXED_ISO);
    expect(consol.promotedToSemantic).toBe(0);
    expect(consol.invalidatedIds).not.toContain(existingPrivateSem.id);

    const updBlocked = await registry.getTool('memory.update')!.execute(
      { memoryId: existingPrivateSem.id, title: '尝试修改' },
      ctx,
    );
    expect(updBlocked.kind === 'blocked' && updBlocked.code === 'privacy_restricted').toBe(true);

    const forgetBlocked = await registry.getTool('memory.forget')!.execute(
      { memoryId: existingPrivateSem.id },
      ctx,
    );
    expect(forgetBlocked.kind === 'blocked' && forgetBlocked.code === 'privacy_restricted').toBe(true);

    // Incognito blocks memory.forget
    await secretStore.saveApiKey('sk-test-r3-forget-1234567890');
    let step = 0;
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async () => {
        step += 1;
        if (step === 1) {
          return new Response(
            JSON.stringify({
              choices: [{
                finish_reason: 'tool_calls',
                message: {
                  content: '',
                  tool_calls: [{
                    id: 'tc-forget-incog',
                    type: 'function',
                    function: { name: 'memory__forget', arguments: JSON.stringify({ memoryId: existingPrivateSem.id }) },
                  }],
                },
              }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'done' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    const incogForget = await runtime.runTurn({
      sessionId: 'incog-r3-a02',
      input: '忘掉记忆',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
      incognito: true,
    });
    expect(incogForget.toolTrace[0]?.errorCode).toBe('incognito_blocked');
  });

  it('R3-A03: enforces records.query allowlist, filters chat.search_history sessions/status/credentials, and blocks chat.search_history in incognito', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    const queryTool = registry.getTool('records.query')!;
    expect(queryTool.definition.parameters.properties?.collection).toMatchObject({
      type: 'string',
      enum: expect.arrayContaining(['tasks', 'dailyStats', 'reflectionLetters']),
    });
    expect(queryTool.validateArgs!({ collection: 'aiChatMessages' }).ok).toBe(false);
    expect(queryTool.validateArgs!({ collection: 'aiMemoryCards' }).ok).toBe(false);
    const execBlocked = await queryTool.execute({ collection: 'aiChatSessions' }, ctx);
    expect(execBlocked.kind === 'blocked' && execBlocked.code === 'invalid_collection').toBe(true);
    const execAllowed = await queryTool.execute({ collection: 'dailyStats' }, ctx);
    expect(execAllowed.kind).toBe('ok');

    // Sessions: deleted, archived, incognito, normal
    await adapter.db.upsertEntity('aiChatSessions', {
      id: 's-deleted',
      title: '已删',
      source: 'ai-assistant',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      archivedAt: null,
      deletedAt: FIXED_ISO,
    } as never);
    await adapter.db.upsertEntity('aiChatSessions', {
      id: 's-archived',
      title: '归档',
      source: 'ai-assistant',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      archivedAt: FIXED_ISO,
    });
    await adapter.db.upsertEntity('aiChatSessions', {
      id: 's-incog-flag',
      title: '无痕',
      source: 'ai-assistant',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      archivedAt: null,
      incognito: true,
    } as never);
    await adapter.db.upsertEntity('aiChatSessions', {
      id: 's-ok',
      title: '正常',
      source: 'ai-assistant',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      archivedAt: null,
    });

    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-del', sessionId: 's-deleted', role: 'user', text: '暗号芒果', blocks: [], status: 'complete', createdAt: FIXED_ISO,
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-arch', sessionId: 's-archived', role: 'user', text: '暗号芒果', blocks: [], status: 'complete', createdAt: FIXED_ISO,
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-iflag', sessionId: 's-incog-flag', role: 'user', text: '暗号芒果', blocks: [], status: 'complete', createdAt: FIXED_ISO,
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-iprefix', sessionId: 'incognito:xyz', role: 'user', text: '暗号芒果', blocks: [], status: 'complete', createdAt: FIXED_ISO,
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-stream', sessionId: 's-ok', role: 'assistant', text: '暗号芒果', blocks: [], status: 'streaming', createdAt: FIXED_ISO,
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-cred', sessionId: 's-ok', role: 'user', text: '暗号芒果 sk-secret1234567890abcd', blocks: [], status: 'complete', createdAt: FIXED_ISO,
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-good', sessionId: 's-ok', role: 'assistant', text: '可见暗号芒果内容', blocks: [], status: 'complete', createdAt: FIXED_ISO,
    });

    const hitsRes = await registry.getTool('chat.search_history')!.execute({ query: '芒果' }, ctx);
    expect(hitsRes.kind).toBe('ok');
    if (hitsRes.kind === 'ok') {
      const hits = hitsRes.data.hits as Array<{ content: string }>;
      expect(hits.map((h) => h.content)).toEqual(['可见暗号芒果内容']);
    }

    // Incognito blocks chat.search_history
    await secretStore.saveApiKey('sk-test-r3-chat-1234567890');
    let step = 0;
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async () => {
        step += 1;
        if (step === 1) {
          return new Response(
            JSON.stringify({
              choices: [{
                finish_reason: 'tool_calls',
                message: {
                  content: '',
                  tool_calls: [{
                    id: 'tc-chat-incog',
                    type: 'function',
                    function: { name: 'chat__search_history', arguments: JSON.stringify({ query: '芒果' }) },
                  }],
                },
              }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'done' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    const incogChat = await runtime.runTurn({
      sessionId: 'incog-r3-a03',
      input: '搜索历史',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
      incognito: true,
    });
    expect(incogChat.toolTrace[0]?.errorCode).toBe('incognito_blocked');
  });

  it('R3-A04: validates web.search query, blocks when disabled before tier_b draft, includes query in summary, and delivers answer/citations without setting committedMutations', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    expect(registry.getTool('web.search')!.validateArgs!({ query: '   ' }).ok).toBe(false);
    expect(registry.getTool('web.search')!.validateArgs!({ query: ' 青竹 ' }).normalized?.query).toBe('青竹');

    await secretStore.saveApiKey('sk-test-r3-ws-1234567890');
    await secretStore.saveWebSearchKey('tvly-test-key');
    await adapter.db.updateSettings({ ai: { outboundPolicy: 'confirm-local', enableWebSearch: false } });

    let llmCalls = 0;
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async (url) => {
        if (String(url).includes('tavily.com')) {
          return new Response(
            JSON.stringify({
              answer: '青竹是一款本地优先的个人成长助手。',
              results: [
                { title: '青竹官网', url: 'https://qingzhuapp.cn', content: '支持每日总结、专注与记忆。' },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        llmCalls += 1;
        if (llmCalls % 2 === 1) {
          return new Response(
            JSON.stringify({
              choices: [{
                finish_reason: 'tool_calls',
                message: {
                  content: '',
                  tool_calls: [{
                    id: `tc-ws-${llmCalls}`,
                    type: 'function',
                    function: { name: 'web__search', arguments: JSON.stringify({ query: '青竹特点' }) },
                  }],
                },
              }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '搜索被拦截' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const disabledTurn = await runtime.runTurn({
      sessionId: 'ws-disabled',
      input: '搜索青竹',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
    });
    expect(disabledTurn.status).toBe('completed');
    expect(disabledTurn.toolTrace[0]?.errorCode).toBe('web_search_disabled');

    await adapter.db.updateSettings({ ai: { outboundPolicy: 'confirm-local', enableWebSearch: true } });
    const confirmTurn = await runtime.runTurn({
      sessionId: 'ws-enabled',
      input: '搜索青竹',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
    });
    expect(confirmTurn.status).toBe('awaiting_approval');
    expect(confirmTurn.pendingActions?.[0]?.summary).toContain('「青竹特点」');

    const resumed = await runtime.resumePending({
      runId: confirmTurn.runId,
      approvedToolCallIds: [confirmTurn.pendingActions![0].toolCallId],
    });
    expect(resumed.ok).toBe(true);
    expect(resumed.committedMutations).toBe(false);
    expect(resumed.replyText).toContain('青竹是一款本地优先的个人成长助手。');
    expect(resumed.replyText).toContain('青竹官网');
    expect(resumed.replyText).toContain('https://qingzhuapp.cn');
    expect(resumed.replyText).toContain('支持每日总结、专注与记忆。');
  });

  it('R3-A05: resumePending validates all selected actions atomically in Phase 1 before executing any tool', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
    });

    const action1: AgentPendingActionDraft = {
      toolCallId: 'tc-atomic-1',
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '创建任务',
      summary: '创建有效任务',
      args: { title: '不应写入的任务', planDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: computeIdempotencyKey('run-atomic', 'tc-atomic-1', 'task.create', { title: '不应写入的任务', planDate: MOBILE_ANCHOR_DATE }),
    };
    const action2: AgentPendingActionDraft = {
      toolCallId: 'tc-atomic-2',
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '创建任务2',
      summary: '参数异常任务',
      args: { title: '待篡改任务', planDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: computeIdempotencyKey('run-atomic', 'tc-atomic-2', 'task.create', { title: '待篡改任务', planDate: MOBILE_ANCHOR_DATE }),
    };

    await internals.aiMemory.savePendingRun({
      runId: 'run-atomic',
      sessionId: 's-atomic',
      assistantMessageId: 'msg-atomic',
      stateJson: { pendingActions: [action1, action2], activeDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: action1.idempotencyKey,
      status: 'awaiting_approval',
      expiresAt: '2027-01-02T12:00:00.000+08:00',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });

    // Fail action2 via invalid_args (empty bad date range) -> action1 must NOT execute!
    const invalidRes = await runtime.resumePending({
      runId: 'run-atomic',
      approvedToolCallIds: ['tc-atomic-1', 'tc-atomic-2'],
      modifiedArgsByToolCallId: {
        'tc-atomic-2': { startDate: '2027-01-10', endDate: '2027-01-01' },
      },
    });
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.committedMutations).toBe(false);
    expect(invalidRes.error?.code).toBe('invalid_args');
    expect((await adapter.db.getSnapshot()).tasks).toHaveLength(0);
    expect((await internals.aiMemory.getPendingRun('run-atomic'))?.status).toBe('awaiting_approval');

    // Fail action2 via tier_c_blocked -> action1 must NOT execute!
    const actionTierC: AgentPendingActionDraft = {
      ...action2,
      toolCallId: 'tc-atomic-tc',
      args: { title: '待升级', planDate: MOBILE_ANCHOR_DATE, hardDelete: true },
      idempotencyKey: 'idem-tc-block',
    };
    await internals.aiMemory.savePendingRun({
      runId: 'run-atomic-tc',
      sessionId: 's-atomic',
      assistantMessageId: 'msg-atomic-tc',
      stateJson: { pendingActions: [action1, actionTierC], activeDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: action1.idempotencyKey,
      status: 'awaiting_approval',
      expiresAt: '2027-01-02T12:00:00.000+08:00',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });
    const tierCRes = await runtime.resumePending({
      runId: 'run-atomic-tc',
      approvedToolCallIds: ['tc-atomic-1', 'tc-atomic-tc'],
    });
    expect(tierCRes.ok).toBe(false);
    expect(tierCRes.committedMutations).toBe(false);
    expect(tierCRes.error?.code).toBe('tier_c_blocked');
    expect((await adapter.db.getSnapshot()).tasks).toHaveLength(0);
    expect((await internals.aiMemory.getPendingRun('run-atomic-tc'))?.status).toBe('awaiting_approval');

    // Fail action2 via occ_conflict -> action1 must NOT execute!
    const actionOcc: AgentPendingActionDraft = {
      ...action2,
      toolCallId: 'tc-atomic-occ',
      args: { title: '过期锁', planDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [{ collection: 'tasks', entityId: 'missing-or-modified', expectedUpdatedAt: '2026-01-01T00:00:00.000Z' }],
      idempotencyKey: 'idem-occ-block',
    };
    await internals.aiMemory.savePendingRun({
      runId: 'run-atomic-occ',
      sessionId: 's-atomic',
      assistantMessageId: 'msg-atomic-occ',
      stateJson: { pendingActions: [action1, actionOcc], activeDate: MOBILE_ANCHOR_DATE },
      expectedVersions: actionOcc.expectedVersions,
      idempotencyKey: action1.idempotencyKey,
      status: 'awaiting_approval',
      expiresAt: '2027-01-02T12:00:00.000+08:00',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });
    const occRes = await runtime.resumePending({
      runId: 'run-atomic-occ',
      approvedToolCallIds: ['tc-atomic-1', 'tc-atomic-occ'],
    });
    expect(occRes.ok).toBe(false);
    expect(occRes.committedMutations).toBe(false);
    expect(occRes.error?.code).toBe('occ_conflict');
    expect((await adapter.db.getSnapshot()).tasks).toHaveLength(0);
    expect((await internals.aiMemory.getPendingRun('run-atomic-occ'))?.status).toBe('awaiting_approval');
  });

  it('R3-A06: handles <ds_safety> paired blocks, stray </think> splits, tag boundary checks, and empty choices errors', async () => {
    const codec = { encodeDots: true, toWireName: (n: string) => n, toCanonicalName: (n: string) => n };
    const deltas: string[] = [];
    parseSseTextBuffer(
      'data: {"choices":[{"delta":{"content":"前<ds_safety>内部校验"}}]}\n\n'
      + 'data: {"choices":[{"delta":{"content":"</ds_sa"}}]}\n\n'
      + 'data: {"choices":[{"delta":{"content":"fety>中</thi"}}]}\n\n'
      + 'data: {"choices":[{"delta":{"content":"nk><tool_caller>ok</tool_caller><thinking>hi</thinking>后"}}]}\n\n',
      codec,
      { onTextDelta: (c) => deltas.push(c) },
    );
    expect(deltas.join('')).toBe('前中<tool_caller>ok</tool_caller><thinking>hi</thinking>后');

    const strErrRes = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test-123',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
      fetchImpl: async () => new Response(JSON.stringify({ choices: [], error: '服务繁忙请稍后' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    });
    expect(strErrRes.ok).toBe(false);
    expect(strErrRes.error?.message).toContain('服务繁忙请稍后');

    const emptyChoicesRes = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test-123',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
      fetchImpl: async () => new Response(JSON.stringify({ choices: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    });
    expect(emptyChoicesRes.ok).toBe(false);
    expect(emptyChoicesRes.error?.message).toContain('choices 为空');
  });

  it('R3-A07: normalizes nested vs flat changes in applyModifiedArgs, diet.update, and habit.update', async () => {
    const flatFromNested = applyModifiedArgs(
      { recordId: 'd-1', name: '午饭', calories: 500 },
      { changes: { calories: 650 } },
      'diet.update',
    );
    expect(flatFromNested.calories).toBe(650);
    expect(flatFromNested.changes).toBeUndefined();

    const nestedFromFlat = applyModifiedArgs(
      { taskId: 't-1', changes: { title: '旧任务' } },
      { description: '新说明' },
      'task.updateFields',
    );
    expect((nestedFromFlat.changes as Record<string, unknown>).description).toBe('新说明');
    expect(nestedFromFlat.description).toBeUndefined();

    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    const diet: DietRecord = {
      id: 'd-1',
      date: MOBILE_ANCHOR_DATE,
      time: '12:00',
      type: 'lunch',
      name: '沙拉',
      tags: ['homemade'],
      calories: 320,
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    };
    await adapter.db.upsertEntity('dietRecords', diet);
    const dietUpd = await registry.getTool('diet.update')!.execute(
      { recordId: 'd-1', changes: { name: '鸡胸沙拉', calories: 410 } },
      ctx,
    );
    expect(dietUpd.kind).toBe('ok');
    expect((await internals.collections.getEntityById('dietRecords', 'd-1'))?.name).toBe('鸡胸沙拉');
    expect((await internals.collections.getEntityById('dietRecords', 'd-1'))?.calories).toBe(410);

    const habit: Habit = {
      id: 'h-1',
      title: '喝水',
      type: 'count',
      goal: 6,
      unit: '杯',
      frequency: { type: 'daily' },
      archived: false,
      color: '#4F8A6B',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    };
    await adapter.db.upsertEntity('habits', habit);
    const habitUpd = await registry.getTool('habit.update')!.execute(
      { habitId: 'h-1', changes: { title: '每日饮水', goal: 8 } },
      ctx,
    );
    expect(habitUpd.kind).toBe('ok');
    expect((await internals.collections.getEntityById('habits', 'h-1'))?.title).toBe('每日饮水');
    expect((await internals.collections.getEntityById('habits', 'h-1'))?.goal).toBe(8);
  });

  it('R3-A08: records and reverts noteTrash entries on undo of notes.soft_delete and notes.restore', async () => {
    const { adapter, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const notesTrash = new Map<string, NotesTrashEntry>();
    const undoEngine = createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO), notesTrash);
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, undoEngine, notesTrash);

    await notesFs.writeNote('Inbox/todo.md', '# 待办');
    const delRes = await registry.getTool('notes.soft_delete')!.execute({ relativePath: 'Inbox/todo.md' }, ctx);
    expect(delRes.kind).toBe('ok');
    if (delRes.kind !== 'ok' || !delRes.undoToken) throw new Error('expected ok with undoToken');
    const trashId = delRes.data.trashId as string;
    expect(notesTrash.has(trashId)).toBe(true);

    const undoDel = await undoEngine.undo(delRes.undoToken);
    expect(undoDel.ok).toBe(true);
    expect(notesTrash.has(trashId)).toBe(false);
    expect((await notesFs.readNote('Inbox/todo.md'))?.content).toBe('# 待办');

    // Soft delete again, then restore, then undo restore -> trashId must be restored into notesTrash
    const delRes2 = await registry.getTool('notes.soft_delete')!.execute({ relativePath: 'Inbox/todo.md' }, ctx);
    if (delRes2.kind !== 'ok') throw new Error('expected ok');
    const trashId2 = delRes2.data.trashId as string;
    expect(notesTrash.has(trashId2)).toBe(true);

    const restoreRes = await registry.getTool('notes.restore')!.execute({ trashId: trashId2 }, ctx);
    if (restoreRes.kind !== 'ok' || !restoreRes.undoToken) throw new Error('expected ok with undoToken');
    expect(notesTrash.has(trashId2)).toBe(false);

    const undoRestore = await undoEngine.undo(restoreRes.undoToken);
    expect(undoRestore.ok).toBe(true);
    expect(notesTrash.has(trashId2)).toBe(true);
    expect(await notesFs.readNote('Inbox/todo.md')).toBeNull();
  });
});
