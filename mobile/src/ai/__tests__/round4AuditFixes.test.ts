import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import type { AgentPendingActionDraft, Course, DietRecord, FocusLog, Habit, Task } from '@/shared/desktopCore';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { buildMemoryTailContext } from '../memoryEngine';
import { createMobileAgentRuntime } from '../mobileAgentRuntime';
import { computeIdempotencyKey } from '../riskPolicyAndOcc';
import { callOpenAiCompatibleStep, decodeSseEventStream, parseSseTextBuffer } from '../sseClient';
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
  return { adapter, secretStore, notesFs, driver };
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
    sessionId: 'r4-session',
    runId: 'r4-run',
    toolCallId: 'r4-tc',
    settings,
    loadedExtraDomains: new Set<string>(),
  };
};

const makeSseStream = (chunks: string[]): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
};

describe('Round-4 audit regressions (R4-A01..R4-A09)', () => {
  it('R4-A01: isolates incognito prefix/flag sessions in memory and blocks memory.search, profile.get, and memory.list_commitments', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    await secretStore.saveApiKey('sk-test-r4-incog-1234567890');

    const capturedMessages: Array<Array<{ role: string; content: string }>> = [];
    let callStep = 0;
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content: string }>;
        };
        capturedMessages.push(body.messages);
        callStep += 1;
        if (callStep === 1) {
          return new Response(
            JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '普通会话回复' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (callStep === 2) {
          return new Response(
            JSON.stringify({
              choices: [{
                finish_reason: 'tool_calls',
                message: {
                  content: '',
                  tool_calls: [
                    { id: 'tc-ms', type: 'function', function: { name: 'memory__search', arguments: '{}' } },
                    { id: 'tc-pg', type: 'function', function: { name: 'profile__get', arguments: '{}' } },
                    { id: 'tc-mc', type: 'function', function: { name: 'memory__list_commitments', arguments: '{}' } },
                  ],
                },
              }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '无痕完成' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    // Normal turn seeds chatHistory on session 'shared-s'
    await runtime.runTurn({
      sessionId: 'shared-s',
      input: '机密历史消息ABC',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
    });

    // Incognito flag on same sessionId must NOT read chatHistory and must block all 3 read tools
    const incogTurn = await runtime.runTurn({
      sessionId: 'shared-s',
      input: '查记忆和画像',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
      incognito: true,
    });
    const incogPrompt = capturedMessages[1].map((m) => m.content).join('\n');
    expect(incogPrompt).not.toContain('机密历史消息ABC');
    expect(incogTurn.toolTrace.map((t) => t.errorCode)).toEqual([
      'incognito_blocked',
      'incognito_blocked',
      'incognito_blocked',
    ]);

    // SessionId prefix 'Incognito:' without explicit flag stores pending run in memory only
    const demoIncog = await runtime.runTurn({
      sessionId: 'Incognito:room-1',
      input: '创建无痕草稿',
      demoMode: true,
    });
    expect(demoIncog.status).toBe('awaiting_approval');
    expect(await internals.aiMemory.getPendingRun(demoIncog.runId)).toBeNull();
    expect(await runtime.listPendingRuns()).toHaveLength(0);
    const explicitList = await runtime.listPendingRuns('Incognito:room-1');
    expect(explicitList.map((r) => r.runId)).toEqual([demoIncog.runId]);

    const resumed = await runtime.resumePending({
      runId: demoIncog.runId,
      approvedToolCallIds: [demoIncog.pendingActions![0].toolCallId],
    });
    expect(resumed.ok).toBe(true);
    expect(await internals.aiMemory.hasIdempotencyKey(demoIncog.pendingActions![0].idempotencyKey, FIXED_ISO)).toBe(false);
    expect(await runtime.listPendingRuns('Incognito:room-1')).toHaveLength(0);

    // Reject in-memory incognito run
    const demoIncog2 = await runtime.runTurn({
      sessionId: 'incognito:room-2',
      input: '待拒绝无痕草稿',
      demoMode: true,
    });
    expect((await runtime.rejectPending(demoIncog2.runId, 'no')).ok).toBe(true);
    expect(await runtime.listPendingRuns('incognito:room-2')).toHaveLength(0);
  });

  it('R4-A02: redacts soft-deleted memories, soft_forget targets, and targets with older tainted audit rows even with limit: 1', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const { aiMemory } = internals;
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    const softDelMem = await aiMemory.addMemoryItem({
      memoryType: 'episodic',
      domain: 'study',
      title: '即将软删记忆',
      content: '每天晚上 20 点复习高数 1 小时',
      segmentedText: '高数 复习',
      tags: [],
      validFrom: MOBILE_ANCHOR_DATE,
      validTo: null,
      createdAt: '2027-01-01T08:00:00.000Z',
      status: 'active',
      importance: 6,
      confidence: 0.9,
      evidenceCount: 1,
      lastAccessedAt: '2027-01-01T08:00:00.000Z',
      lastConfirmedAt: '2027-01-01T08:00:00.000Z',
      pinned: false,
      authority: 'ai_inferred',
      privacyLevel: 'standard',
      provenance: [],
      actor: 'ai',
    });
    await aiMemory.forgetMemoryItem(softDelMem.id, {
      soft: true,
      actor: 'user',
      reason: 'soft_forget_test',
      nowIso: '2027-01-01T09:00:00.000Z',
    });

    // Target with an older soft_forget/hard_forget row hidden behind a newer clean update row
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'tainted-old',
      action: 'soft_forget',
      actor: 'user',
      beforeJson: JSON.stringify({ title: '旧遗忘' }),
      afterJson: null,
      reason: 'old_soft',
      createdAt: '2027-01-01T07:00:00.000Z',
    });
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'tainted-old',
      action: 'update',
      actor: 'user',
      beforeJson: JSON.stringify({ title: '后续无敏感字段' }),
      afterJson: JSON.stringify({ title: '应被整条屏蔽' }),
      reason: 'latest_clean',
      createdAt: '2027-01-01T11:30:00.000Z',
    });

    // Newer clean record for another target that should remain visible when limit: 1
    await aiMemory.appendAuditLog({
      targetTable: 'memory_items',
      targetId: 'clean-target',
      action: 'insert',
      actor: 'ai',
      beforeJson: null,
      afterJson: JSON.stringify({ title: '干净审计目标' }),
      reason: 'normal',
      createdAt: '2027-01-01T10:00:00.000Z',
    });

    const res = await registry.getTool('memory.audit_list')!.execute({ limit: 1 }, ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      const logs = res.data.logs as Array<{ targetId: string }>;
      expect(logs).toHaveLength(1);
      expect(logs[0].targetId).toBe('clean-target');
    }

    // Verify targetId-only filter forwards targetId and works cleanly
    const targetOnly = await registry.getTool('memory.audit_list')!.execute({ targetId: 'clean-target', limit: 5 }, ctx);
    expect(targetOnly.kind).toBe('ok');
    if (targetOnly.kind === 'ok') {
      const logs = targetOnly.data.logs as Array<{ targetId: string }>;
      expect(logs.every((l) => l.targetId === 'clean-target')).toBe(true);
    }
  });

  it('R4-A03 & R4-A09(SSE): surfaces streamError, non-JSON event:error, empty SSE streams, and suppresses trailing partial tag prefixes at EOF', async () => {
    const codec = { encodeDots: true, toWireName: (n: string) => n, toCanonicalName: (n: string) => n };

    // parseSseTextBuffer with JSON error object containing HTTP status
    const bufErr = parseSseTextBuffer(
      'data: {"error":{"message":"rate limit hit","code":429}}\n\n',
      codec,
    );
    expect(bufErr.streamError).toEqual({ message: 'rate limit hit', statusCode: 429 });
    expect(bufErr.sawChoiceChunk).toBe(false);

    // decodeSseEventStream with event: error and non-JSON payload
    const streamErr = await decodeSseEventStream(
      makeSseStream(['event: error\n', 'data: upstream gateway failed\n\n']),
      codec,
    );
    expect(streamErr.streamError).toEqual({ message: 'upstream gateway failed' });

    // callOpenAiCompatibleStep classifies numeric statusCode
    const httpErrStep = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      fetchImpl: async () => new Response(
        'data: {"error":{"message":"quota exceeded","status":429}}\n\n',
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    });
    expect(httpErrStep.ok).toBe(false);
    expect(httpErrStep.finishReason).toBe('error');
    expect(httpErrStep.error?.code).toBe('rate-limit');
    expect(httpErrStep.error?.statusCode).toBe(429);

    // callOpenAiCompatibleStep fails non-status stream error with provider message
    const msgErrStep = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      fetchImpl: async () => new Response(
        'event: error\ndata: 模型过载请稍后\n\n',
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    });
    expect(msgErrStep.ok).toBe(false);
    expect(msgErrStep.error?.code).toBe('server-error');
    expect(msgErrStep.error?.message).toContain('模型过载请稍后');

    // Empty SSE stream with no choice chunks -> bad-response
    const emptyStep = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      fetchImpl: async () => new Response(
        'data: [DONE]\n\n',
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    });
    expect(emptyStep.ok).toBe(false);
    expect(emptyStep.error?.code).toBe('bad-response');

    // Trailing partial internal tag prefixes suppressed on flushAll === true
    for (const prefix of ['<think', '<tool_call', '</think', '</ds_safety']) {
      const deltas: string[] = [];
      parseSseTextBuffer(
        `data: {"choices":[{"delta":{"content":"安全内容${prefix}"}}]}\n\n`,
        codec,
        { onTextDelta: (c) => deltas.push(c) },
      );
      expect(deltas.join('')).toBe('安全内容');
    }
  });

  it('R4-A04: enforces all policy checks and tool existence in resumePending Phase 1 before executing any action', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
    });

    const createTaskAction = (id: string): AgentPendingActionDraft => ({
      toolCallId: id,
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '创建任务',
      summary: '不应执行',
      args: { title: '原子拦截测试', planDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: computeIdempotencyKey('run-p1', id, 'task.create', { title: '原子拦截测试' }),
    });

    // 1. web.search local-only policy blocks whole batch
    await adapter.db.updateSettings({ ai: { outboundPolicy: 'local-only', enableWebSearch: true } });
    const wsAction: AgentPendingActionDraft = {
      toolCallId: 'tc-ws-p1',
      toolName: 'web.search',
      riskTier: 'tier_b',
      label: '搜索',
      summary: '搜索测试',
      args: { query: 'test' },
      expectedVersions: [],
      idempotencyKey: 'idem-ws-p1',
    };
    await internals.aiMemory.savePendingRun({
      runId: 'run-p1-ws',
      sessionId: 's-p1',
      assistantMessageId: 'm-p1',
      stateJson: { pendingActions: [createTaskAction('tc-t1'), wsAction], activeDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: 'idem-p1-ws',
      status: 'awaiting_approval',
      expiresAt: '2027-01-02T12:00:00.000+08:00',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });
    const wsRes = await runtime.resumePending({
      runId: 'run-p1-ws',
      approvedToolCallIds: ['tc-t1', 'tc-ws-p1'],
    });
    expect(wsRes.ok).toBe(false);
    expect(wsRes.committedMutations).toBe(false);
    expect(wsRes.error?.code).toBe('outbound_local_only');
    expect(wsRes.error?.retryable).toBe(true);
    expect((await adapter.db.getSnapshot()).tasks).toHaveLength(0);
    expect((await internals.aiMemory.getPendingRun('run-p1-ws'))?.status).toBe('awaiting_approval');

    // 2. tool_not_found returns retryable: false without executing task.create
    const ghostAction: AgentPendingActionDraft = {
      toolCallId: 'tc-ghost',
      toolName: 'nonexistent.tool',
      riskTier: 'tier_b',
      label: '幽灵工具',
      summary: '不存在',
      args: {},
      expectedVersions: [],
      idempotencyKey: 'idem-ghost',
    };
    await internals.aiMemory.savePendingRun({
      runId: 'run-p1-ghost',
      sessionId: 's-p1',
      assistantMessageId: 'm-p1-g',
      stateJson: { pendingActions: [createTaskAction('tc-t2'), ghostAction], activeDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: 'idem-p1-ghost',
      status: 'awaiting_approval',
      expiresAt: '2027-01-02T12:00:00.000+08:00',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });
    const ghostRes = await runtime.resumePending({
      runId: 'run-p1-ghost',
      approvedToolCallIds: ['tc-t2', 'tc-ghost'],
    });
    expect(ghostRes.ok).toBe(false);
    expect(ghostRes.committedMutations).toBe(false);
    expect(ghostRes.error?.code).toBe('tool_not_found');
    expect(ghostRes.error?.retryable).toBe(false);
    expect((await adapter.db.getSnapshot()).tasks).toHaveLength(0);

    // 3. incognito_blocked returns retryable: false without executing task.create
    const memSearchAction: AgentPendingActionDraft = {
      toolCallId: 'tc-incog-ms',
      toolName: 'memory.search',
      riskTier: 'tier_b',
      label: '查记忆',
      summary: '查记忆',
      args: { query: 'x' },
      expectedVersions: [],
      idempotencyKey: 'idem-incog-ms',
    };
    await internals.aiMemory.savePendingRun({
      runId: 'run-p1-incog',
      sessionId: 'incognito:p1',
      assistantMessageId: 'm-p1-i',
      stateJson: { pendingActions: [createTaskAction('tc-t3'), memSearchAction], incognito: true, activeDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: 'idem-p1-incog',
      status: 'awaiting_approval',
      expiresAt: '2027-01-02T12:00:00.000+08:00',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });
    const incogRes = await runtime.resumePending({
      runId: 'run-p1-incog',
      approvedToolCallIds: ['tc-t3', 'tc-incog-ms'],
    });
    expect(incogRes.ok).toBe(false);
    expect(incogRes.error?.code).toBe('incognito_blocked');
    expect(incogRes.error?.retryable).toBe(false);
    expect((await adapter.db.getSnapshot()).tasks).toHaveLength(0);
  });

  it('R4-A05 & R4-A06: defines array item schemas and prevents local_only pagination starvation + clamps memory.search limit', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    const sleepBatchSchema = registry.getTool('sleep.batch_upsert')!.definition.parameters.properties?.records as { items?: { type?: string } };
    const courseSchema = registry.getTool('course.upsert')!.definition.parameters.properties?.schedule as { items?: { type?: string } };
    const letterSchema = registry.getTool('reflectionLetter.generate_or_save')!.definition.parameters.properties?.observations as { items?: { type?: string } };
    expect(sleepBatchSchema.items?.type).toBe('object');
    expect(courseSchema.items?.type).toBe('object');
    expect(letterSchema.items?.type).toBe('object');

    // Add 3 pinned local_only memories and 1 unpinned standard memory
    for (let i = 1; i <= 3; i += 1) {
      await internals.aiMemory.addMemoryItem({
        memoryType: 'semantic',
        domain: 'commitment',
        title: `私密约定 ${i}`,
        content: `每晚 22 点执行私密计划 ${i}`,
        segmentedText: '私密',
        tags: ['commitment'],
        validFrom: MOBILE_ANCHOR_DATE,
        validTo: null,
        createdAt: FIXED_ISO,
        status: 'active',
        importance: 10,
        confidence: 1,
        evidenceCount: 1,
        lastAccessedAt: FIXED_ISO,
        lastConfirmedAt: FIXED_ISO,
        pinned: true,
        authority: 'user_edited',
        privacyLevel: 'local_only',
        provenance: [],
        actor: 'user',
      });
    }
    await internals.aiMemory.addMemoryItem({
      memoryType: 'semantic',
      domain: 'commitment',
      title: '公开学习约定',
      content: '每天早上 9 点在图书馆学英语 45 分钟',
      segmentedText: '图书馆 英语',
      tags: ['commitment'],
      validFrom: MOBILE_ANCHOR_DATE,
      validTo: null,
      createdAt: FIXED_ISO,
      status: 'active',
      importance: 5,
      confidence: 0.9,
      evidenceCount: 1,
      lastAccessedAt: FIXED_ISO,
      lastConfirmedAt: FIXED_ISO,
      pinned: false,
      authority: 'ai_inferred',
      privacyLevel: 'standard',
      provenance: [],
      actor: 'ai',
    });

    // With limit: 1, onlyStandardPrivacy must ensure the standard memory is returned!
    const searchRes = await registry.getTool('memory.search')!.execute({ limit: 1 }, ctx);
    expect(searchRes.kind).toBe('ok');
    if (searchRes.kind === 'ok') {
      const items = searchRes.data.items as Array<{ title: string }>;
      expect(items.map((x) => x.title)).toEqual(['公开学习约定']);
    }

    // Clamp limit: 0 -> 1
    const clampRes = await registry.getTool('memory.search')!.execute({ limit: 0 }, ctx);
    expect(clampRes.kind).toBe('ok');
    if (clampRes.kind === 'ok') {
      expect((clampRes.data.items as unknown[]).length).toBe(1);
    }

    const commitRes = await registry.getTool('memory.list_commitments')!.execute({}, ctx);
    expect(commitRes.kind).toBe('ok');
    if (commitRes.kind === 'ok') {
      const commitments = commitRes.data.commitments as Array<{ title: string }>;
      expect(commitments.map((c) => c.title)).toEqual(['公开学习约定']);
    }

    const tail = await buildMemoryTailContext(internals.aiMemory, '英语', MOBILE_ANCHOR_DATE);
    expect(tail).toContain('公开学习约定');
    expect(tail).not.toContain('私密约定');
  });

  it('R4-A07, R4-A08 & R4-A09(profile): validates tool args, note paths, OCC refs, course existence, and single-write profile privacyLevel', async () => {
    const { adapter, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    // R4-A07: focusLog.replace reads nested changes & checks Number.isFinite
    const focusLog: FocusLog = {
      id: 'fl-r4',
      date: MOBILE_ANCHOR_DATE,
      startTime: '09:00',
      endTime: '09:30',
      duration: 30,
      tag: '阅读',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    };
    await adapter.db.upsertEntity('focusLogs', focusLog);
    const badDur = await registry.getTool('focusLog.replace')!.execute({ logId: 'fl-r4', changes: { duration: Number.NaN } }, ctx);
    expect(badDur.kind).toBe('blocked');
    const okNestedDur = await registry.getTool('focusLog.replace')!.execute({ logId: 'fl-r4', changes: { duration: 45, tag: '精读' } }, ctx);
    expect(okNestedDur.kind).toBe('ok');
    expect((await internals.collections.getEntityById('focusLogs', 'fl-r4'))?.duration).toBe(45);

    // habit.update rejects non-finite goal
    const habit: Habit = {
      id: 'h-r4',
      title: '运动',
      type: 'count',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      color: '#4F8A6B',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    };
    await adapter.db.upsertEntity('habits', habit);
    const badGoal = await registry.getTool('habit.update')!.execute({ habitId: 'h-r4', goal: Number.POSITIVE_INFINITY }, ctx);
    expect(badGoal.kind).toBe('blocked');

    // Note validateArgs rejects dot-segments & .lifemanager; notes.meta_get uses hasOwnProperty
    for (const toolName of ['notes.create_note', 'notes.append_to_note', 'notes.update_note', 'notes.read', 'notes.meta_get']) {
      const tool = registry.getTool(toolName)!;
      expect(tool.validateArgs?.({ relativePath: '.lifemanager/note-meta.json', content: 'x' }).ok).toBe(false);
      expect(tool.validateArgs?.({ relativePath: '../secret.md', content: 'x' }).ok).toBe(false);
      expect(tool.validateArgs?.({ relativePath: 'Inbox/./a.md', content: 'x' }).ok).toBe(false);
      expect(tool.validateArgs?.({ relativePath: 'Inbox/a.md', content: 'x' }).ok).toBe(true);
    }
    await notesFs.writeNote('Inbox/meta.md', '# M');
    const metaProto = await registry.getTool('notes.meta_get')!.execute({ relativePath: 'toString' }, ctx);
    expect(metaProto.kind).toBe('ok');
    if (metaProto.kind === 'ok') {
      expect(metaProto.data.meta).toEqual({ tags: [], starred: false });
    }

    // Invalid explicit dates rejected
    expect((await registry.getTool('sleep.upsert')!.execute({ date: '2027-02-30', bedTime: '23:00', wakeTime: '07:00' }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('diet.create')!.execute({ date: 'bad-date', name: '午饭' }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('water.setAmount')!.execute({ date: 'bad-date', amount: 200 }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('habit.checkIn')!.execute({ habitId: 'h-r4', date: 'bad-date' }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('focusLog.create')!.execute({ date: 'bad-date', duration: 20 }, ctx)).kind).toBe('blocked');
    const progressTask: Task = {
      id: 't-prog-r4',
      title: '读书',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: MOBILE_ANCHOR_DATE,
      progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 0 },
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    };
    await adapter.db.upsertEntity('tasks', progressTask);
    expect((await registry.getTool('progress.log')!.execute({ taskId: 't-prog-r4', delta: 1, date: 'bad-date' }, ctx)).kind).toBe('blocked');

    // Strict HH:MM validation on sleep.upsert & sleep.batch_upsert
    expect((await registry.getTool('sleep.upsert')!.execute({ date: MOBILE_ANCHOR_DATE, bedTime: '24:00', wakeTime: '07:00' }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('sleep.upsert')!.execute({ date: MOBILE_ANCHOR_DATE, bedTime: '23:00', wakeTime: '7:00' }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('sleep.batch_upsert')!.execute({ records: [{ date: MOBILE_ANCHOR_DATE, bedTime: '22:99', wakeTime: '07:00' }] }, ctx)).kind).toBe('blocked');

    // Negative / non-finite calories & cost on diet.create & diet.update
    expect((await registry.getTool('diet.create')!.execute({ name: '饭', calories: -10 }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('diet.create')!.execute({ name: '饭', cost: Number.POSITIVE_INFINITY }, ctx)).kind).toBe('blocked');
    const diet: DietRecord = {
      id: 'd-r4', date: MOBILE_ANCHOR_DATE, time: '12:00', type: 'lunch', name: '面', tags: ['homemade'], createdAt: FIXED_ISO, updatedAt: FIXED_ISO,
    };
    await adapter.db.upsertEntity('dietRecords', diet);
    expect((await registry.getTool('diet.update')!.execute({ recordId: 'd-r4', cost: -1 }, ctx)).kind).toBe('blocked');

    // Non-empty trimmed title on task.updateFields
    expect(registry.getTool('task.updateFields')!.validateArgs?.({ taskId: 't-prog-r4', changes: { title: '   ' } }).ok).toBe(false);

    // weeklyReview date range & non-empty content; reflectionLetter date range
    expect((await registry.getTool('weeklyReview.append')!.execute({ startDate: '2027-01-10', endDate: '2027-01-01', content: 'x' }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('weeklyReview.append')!.execute({ startDate: '2027-01-01', endDate: '2027-01-07', content: '   ' }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('weeklyReview.replace')!.execute({ startDate: '2027-01-01', endDate: '2027-01-07', content: '  ' }, ctx)).kind).toBe('blocked');
    expect((await registry.getTool('reflectionLetter.generate_or_save')!.execute({ weekStart: '2027-01-10', weekEnd: '2027-01-01' }, ctx)).kind).toBe('blocked');

    // R4-A08: course.setException rejects missing course and succeeds for live course
    const missingCourseRes = await registry.getTool('course.setException')!.execute({
      courseId: 'missing-course',
      originalDate: MOBILE_ANCHOR_DATE,
      type: 'cancel',
    }, ctx);
    expect(missingCourseRes.kind === 'blocked' && missingCourseRes.code === 'not_found').toBe(true);
    const liveCourse: Course = {
      id: 'c-r4', name: '高数', semesterId: 'sem-1', color: '#247D4A', schedule: [], createdAt: FIXED_ISO, updatedAt: FIXED_ISO,
    };
    await adapter.db.upsertEntity('courses', liveCourse);
    const okCourseEx = await registry.getTool('course.setException')!.execute({
      courseId: 'c-r4', originalDate: MOBILE_ANCHOR_DATE, type: 'cancel',
    }, ctx);
    expect(okCourseEx.kind).toBe('ok');

    // R4-A08: OCC refs captured for course.setException, dietFavorite.upsert, water.restore_intake
    const privAdapter = createHarness(false);
    await privAdapter.adapter.db.getSnapshot();
    const privInternals = privAdapter.adapter.getInternals();
    const privRuntime = createMobileAgentRuntime({
      internals: privInternals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async () => new Response(
        JSON.stringify({
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              content: '',
              tool_calls: [
                {
                  id: 'tc-occ-course',
                  type: 'function',
                  function: {
                    name: 'course__setException',
                    arguments: JSON.stringify({ courseId: 'c-r4', originalDate: MOBILE_ANCHOR_DATE, type: 'cancel' }),
                  },
                },
                {
                  id: 'tc-occ-fav',
                  type: 'function',
                  function: {
                    name: 'dietFavorite__upsert',
                    arguments: JSON.stringify({ id: 'fav-1', name: '燕麦杯' }),
                  },
                },
                {
                  id: 'tc-occ-water',
                  type: 'function',
                  function: {
                    name: 'water__restore_intake',
                    arguments: JSON.stringify({ date: MOBILE_ANCHOR_DATE, intakeId: 'wi-1' }),
                  },
                },
              ],
            },
          }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    // R4-A09: upsertProfileField writes restricted privacyLevel in a single atomic call (1 audit row, no transient standard)
    const up = await privRuntime.upsertProfileField({
      fieldKey: 'private_bio',
      category: '隐私',
      label: '私密备注',
      valueText: '每晚 23:00 冥想 15 分钟',
      lock: true,
      privacyLevel: 'local_only',
    });
    expect(up.ok).toBe(true);
    expect(up.field?.privacyLevel).toBe('local_only');
    const fieldLogs = await privInternals.aiMemory.listAuditLogs('user_profile_fields', 'private_bio', 10);
    expect(fieldLogs).toHaveLength(1);
    expect(fieldLogs[0].afterJson).toContain('"local_only"');

    // Verify runtime-generated pendingActions capture OCC refs for all 3 tools
    await privAdapter.secretStore.saveApiKey('sk-test-occ-1234567890');
    await privAdapter.adapter.db.upsertEntity('courses', liveCourse);
    await privAdapter.adapter.db.upsertEntity('dietFavorites', {
      id: 'fav-1', name: '旧燕麦', icons: [], tags: ['homemade'], createdAt: FIXED_ISO, updatedAt: FIXED_ISO,
    });
    await privAdapter.adapter.db.upsertEntity('waterRecords', {
      id: 'w-r4',
      date: MOBILE_ANCHOR_DATE,
      amount: 0,
      goal: 2000,
      goalUpdatedAt: FIXED_ISO,
      intakes: [{ intakeId: 'wi-1', time: '09:00', amount: 300, createdAt: FIXED_ISO, updatedAt: FIXED_ISO, deletedAt: FIXED_ISO }],
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });
    await privAdapter.adapter.db.updateSettings({ ai: { autoLowRiskWrites: false } });
    const occTurn = await privRuntime.runTurn({
      sessionId: 'occ-r4',
      input: '检查OCC',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
    });
    expect(occTurn.status).toBe('awaiting_approval');
    const byTool = new Map((occTurn.pendingActions ?? []).map((a) => [a.toolName, a.expectedVersions]));
    expect(byTool.get('course.setException')).toEqual([
      expect.objectContaining({ collection: 'courses', entityId: 'c-r4' }),
    ]);
    expect(byTool.get('dietFavorite.upsert')).toEqual([
      expect.objectContaining({ collection: 'dietFavorites', entityId: 'fav-1' }),
    ]);
    expect(byTool.get('water.restore_intake')).toEqual([
      expect.objectContaining({ collection: 'waterRecords', entityId: 'wi-1', date: MOBILE_ANCHOR_DATE }),
    ]);
  });
});
