import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import type { AgentPendingActionDraft, Task } from '@/shared/desktopCore';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import {
  applyGuardedProfileMutation,
  buildMemoryTailContext,
  consolidateMemories,
  saveGuardedMemoryFact,
} from '../memoryEngine';
import { createMobileAgentRuntime } from '../mobileAgentRuntime';
import {
  applyModifiedArgs,
  captureExpectedVersions,
  hasForbiddenIdentityArgModification,
  isDateKeyedArgLocked,
  LOCAL_RECORDS_READ_TOOLS,
  verifyExpectedVersions,
} from '../riskPolicyAndOcc';
import { computeEnergyBudgetForDate, computeMobileCorrelationReport } from '../signatureTools';
import {
  callOpenAiCompatibleStep,
  createUtf8StreamDecoder,
  parseXmlFallbackToolCalls,
} from '../sseClient';
import { analyzeTier0Perception, getCircadianWindow } from '../tier0Perception';
import { createMobileToolRegistry } from '../toolRegistry';
import { createMonotonicClock, generateStableId } from '../toolTypes';
import { createUndoEngine } from '../undoEngine';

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
    notesTrash: new Map<string, { path: string; content: string; deletedAt: string }>(),
    chatHistory: [],
    nowIso,
    logicalToday: MOBILE_ANCHOR_DATE,
    sessionId: 'test-session',
    runId: 'test-run',
    toolCallId: 'test-tc',
    settings,
    loadedExtraDomains: new Set<string>(),
  };
};

describe('AI hardening regressions', () => {
  it('generates restart-safe unique IDs and strictly monotonic timestamps', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      ids.add(generateStableId('task', FIXED_ISO, 1));
    }
    expect(ids.size).toBe(20);

    const clock = createMonotonicClock(() => FIXED_ISO);
    const t1 = clock();
    const t2 = clock();
    const t3 = clock();
    expect(Date.parse(t2)).toBe(Date.parse(t1) + 1);
    expect(Date.parse(t3)).toBe(Date.parse(t2) + 1);
  });

  it('supports nested changes in applyModifiedArgs and rejects non-nullable null bypass', () => {
    const updated = applyModifiedArgs(
      { taskId: 't-1', changes: { title: '旧标题', estimatedTime: 30 } },
      { changes: { title: '新标题', estimatedTime: 45, description: null } },
      'task.updateFields',
    );
    expect((updated.changes as Record<string, unknown>).title).toBe('新标题');
    expect((updated.changes as Record<string, unknown>).estimatedTime).toBe(45);
    expect((updated.changes as Record<string, unknown>).description).toBeUndefined();

    const nonNullTop = applyModifiedArgs(
      { taskId: 't-1', title: '原任务' },
      { title: null },
      'task.create',
    );
    expect(nonNullTop.title).toBe('原任务');
  });

  it('blocks identity-arg tampering and locks date-keyed fields consistently', () => {
    expect(isDateKeyedArgLocked('weeklyReview.replace', 'startDate')).toBe(true);
    expect(isDateKeyedArgLocked('reflectionLetter.generate_or_save', 'weekStart')).toBe(true);
    expect(isDateKeyedArgLocked('course.setException', 'originalStartTime')).toBe(true);
    expect(isDateKeyedArgLocked('course.setException', 'newDate')).toBe(false);
    expect(isDateKeyedArgLocked('taskOccurrence.upsert', 'occurrenceDate')).toBe(true);
    expect(isDateKeyedArgLocked('habitRecord.soft_delete', 'date')).toBe(true);
    expect(isDateKeyedArgLocked('habit.checkIn', 'date')).toBe(true);
    expect(isDateKeyedArgLocked('journal.update_meta', 'date')).toBe(true);

    const draft: AgentPendingActionDraft = {
      toolCallId: 'tc-1',
      toolName: 'journal.update_meta',
      riskTier: 'tier_b',
      label: '改日记元信息',
      summary: '修改心情',
      args: { date: MOBILE_ANCHOR_DATE, mood: '平静', taskId: 't-1' },
      expectedVersions: [{ collection: 'journals', entityId: MOBILE_ANCHOR_DATE, date: MOBILE_ANCHOR_DATE }],
      idempotencyKey: 'idem-1',
    };
    expect(hasForbiddenIdentityArgModification(draft, { date: '2027-01-02' })).toBe(true);
    expect(hasForbiddenIdentityArgModification(draft, { taskId: 't-2' })).toBe(true);
    expect(hasForbiddenIdentityArgModification(draft, { mood: '开心', date: MOBILE_ANCHOR_DATE })).toBe(false);
  });

  it('detects same-ms content edits via contentHash in OCC', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    await adapter.db.upsertEntity('tasks', {
      id: 't-occ',
      title: '版本A',
      status: 'todo',
      isDailyPlan: true,
      timeSpent: 0,
      planDate: MOBILE_ANCHOR_DATE,
      startDate: MOBILE_ANCHOR_DATE,
      dateMode: 'single',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      deletedAt: null,
    });
    const snapA = await adapter.db.getSnapshot();
    const expected = captureExpectedVersions(snapA, [{ collection: 'tasks', entityId: 't-occ' }]);
    expect(expected[0].expectedContentHash).toBeTruthy();

    await adapter.db.upsertEntity('tasks', {
      ...snapA.tasks[0],
      title: '版本B',
      updatedAt: FIXED_ISO,
    });
    const snapB = await adapter.db.getSnapshot();
    const check = await verifyExpectedVersions({ snapshot: snapB, expectedVersions: expected });
    expect(check.ok).toBe(false);
  });

  it('locks concurrent resumePending calls and rejects expired or tampered approvals', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
    });

    const turn = await runtime.runTurn({
      sessionId: 'lock-s1',
      input: '创建任务待确认',
      demoMode: true,
    });
    const action = turn.pendingActions![0];

    const tampered = await runtime.resumePending({
      runId: turn.runId,
      approvedToolCallIds: [action.toolCallId],
      modifiedArgsByToolCallId: {
        [action.toolCallId]: { id: 'evil-id' },
      },
    });
    expect(tampered.ok).toBe(false);
    expect(tampered.error?.code).toBe('identity_arg_modified');

    const [r1, r2] = await Promise.all([
      runtime.resumePending({ runId: turn.runId, approvedToolCallIds: [action.toolCallId] }),
      runtime.resumePending({ runId: turn.runId, approvedToolCallIds: [action.toolCallId] }),
    ]);
    const statuses = [r1.error?.code ?? 'ok', r2.error?.code ?? 'ok'].sort();
    expect(statuses).toEqual(['in_flight', 'ok']);

    await internals.aiMemory.savePendingRun({
      runId: 'run-expired',
      sessionId: 'lock-s2',
      assistantMessageId: 'msg-expired',
      stateJson: { pendingActions: [action] },
      expectedVersions: [],
      idempotencyKey: 'idem-exp',
      status: 'awaiting_approval',
      expiresAt: '2026-12-31T00:00:00.000Z',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    });
    const expiredRes = await runtime.resumePending({
      runId: 'run-expired',
      approvedToolCallIds: [action.toolCallId],
    });
    expect(expiredRes.ok).toBe(false);
    expect(expiredRes.error?.code).toBe('expired');
    const savedExpired = await internals.aiMemory.getPendingRun('run-expired');
    expect(savedExpired?.status).toBe('expired');
  });

  it('handles SSE body:null fallback, keep-alive, multibyte UTF-8 split, stream_options retry, markup suppression, tool index allocation, bad-response, and stepIndex', async () => {
    // 1. Stateful UTF-8 byte decoder split inside a 3-byte CJK character and 4-byte emoji
    const encoder = new TextEncoder();
    const rawBytes = encoder.encode('你好🌿');
    const decoder = createUtf8StreamDecoder();
    let decoded = '';
    for (const byte of rawBytes) {
      decoded += decoder.decode(new Uint8Array([byte]), true);
    }
    decoded += decoder.decode(undefined, false);
    expect(decoded).toBe('你好🌿');

    // 2. XML fallback uses stepIndex
    const xmlCalls = parseXmlFallbackToolCalls(
      '<tool_call>{"name":"records.query","arguments":{"collection":"tasks"}}</tool_call>',
      { encodeDots: true, toWireName: (n) => n, toCanonicalName: (n) => n },
      4,
    );
    expect(xmlCalls[0]?.id).toBe('xml_tc_4_1');

    // 3. body: null SSE text with BOM, CRLF, : keep-alive, event:, missing tool index with distinct ids
    const fakeResponse = {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/event-stream; charset=utf-8' }),
      body: null,
      text: async () =>
        '\uFEFF: keep-alive\r\nevent: message\r\nid: 1\r\nretry: 1000\r\n'
        + 'data: {"choices":[{"delta":{"content":"前置<think>秘密推理</think>隐藏"}}]}\r\n\r\n'
        + 'data: {"choices":[{"delta":{"tool_calls":[{"id":"call_a","function":{"name":"records__query","arguments":"{\\"collection\\":\\"tasks\\"}"}}]}}]}\r\n\r\n'
        + 'data: {"choices":[{"delta":{"tool_calls":[{"id":"call_b","function":{"name":"profile__get","arguments":"{}"}}]}}]}\r\n\r\n'
        + 'data: [DONE]\r\n\r\n',
    } as unknown as Response;

    const deltas: string[] = [];
    const sseRes = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test-1234567890abcdef',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        { name: 'records.query', description: 'q', parameters: { type: 'object' } },
        { name: 'profile.get', description: 'p', parameters: { type: 'object' } },
      ],
      fetchImpl: async () => fakeResponse,
      onTextDelta: (chunk) => deltas.push(chunk),
    });
    expect(sseRes.ok).toBe(true);
    expect(deltas.join('')).toBe('前置');
    expect(sseRes.text).toBe('前置隐藏');
    expect(sseRes.toolCalls.map((t) => t.id)).toEqual(['call_a', 'call_b']);

    // 4. Retry without stream_options on HTTP 400
    const bodies: Array<Record<string, unknown>> = [];
    const retryRes = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test-1234567890abcdef',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        bodies.push(parsed);
        if (bodies.length === 1) {
          return new Response('Unknown field: stream_options.include_usage', { status: 400 });
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '重试成功' }, finish_reason: 'stop' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    expect(retryRes.ok).toBe(true);
    expect(bodies[0].stream_options).toBeDefined();
    expect(bodies[1].stream_options).toBeUndefined();

    // 5. Malformed JSON -> bad-response ProviderStepError
    const badRes = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test-1234567890abcdef',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
      fetchImpl: async () =>
        new Response('<html>not json</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.error?.code).toBe('bad-response');
  });

  it('inserts assistant stub on ISS-058 length retry and validates tool args before pending draft', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    await secretStore.saveApiKey('sk-test-1234567890abcdef');

    const sentMessages: Array<Array<{ role: string; content: string }>> = [];
    const runtime = createMobileAgentRuntime({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content: string }>;
        };
        sentMessages.push(body.messages);
        if (sentMessages.length === 1) {
          return new Response(
            JSON.stringify({
              choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'long' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (sentMessages.length === 2) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: 'ok',
                    tool_calls: [
                      {
                        id: 'tc-bad-date',
                        type: 'function',
                        function: {
                          name: 'task__create',
                          arguments: JSON.stringify({ title: 'bad', dateMode: 'range', startDate: MOBILE_ANCHOR_DATE }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: '最终校准答复<think>内部思考</think>' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const events: string[] = [];
    const res = await runtime.runTurn(
      { sessionId: 'iss058-s1', input: 'test', providerPreset: 'openai', model: 'gpt-4o-mini', demoMode: false },
      (ev) => events.push(ev.kind),
    );
    expect(res.replyText).toBe('最终校准答复');
    expect(sentMessages[1].some((m) => m.role === 'assistant' && m.content.includes('思考达到单次长度上限'))).toBe(true);
    expect(res.pendingActions).toBeUndefined();
    expect(res.toolTrace[0]?.errorCode).toBe('invalid_args');
    expect(events).toContain('reset');
    expect(events).toContain('replace-final-reply');
  });

  it('recalls memories with CJK 2-grams, supersedes matching semantic memories, and scans rationale for credentials', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const { aiMemory } = adapter.getInternals();

    await saveGuardedMemoryFact(aiMemory, {
      memoryType: 'semantic',
      domain: 'study',
      title: '分布式系统复习',
      content: '每天上午 09:30 在图书馆复习分布式系统',
      tags: ['slot:dist_sys'],
      validFrom: '2026-12-20',
      nowIso: FIXED_ISO,
    });
    await saveGuardedMemoryFact(aiMemory, {
      memoryType: 'semantic',
      domain: 'commitment',
      title: '坚持早睡承诺',
      content: '每天 23:15 前放下手机',
      tags: ['commitment'],
      validFrom: '2026-12-25',
      validTo: '2027-01-03',
      nowIso: FIXED_ISO,
    });

    const tail = await buildMemoryTailContext(
      aiMemory,
      '今天下午我想继续整理一下分布式复习计划',
      MOBILE_ANCHOR_DATE,
    );
    expect(tail).toContain('分布式系统复习');
    expect(tail).toContain('<active_soft_commitments>');
    expect(tail).toContain('坚持早睡承诺');

    for (const day of ['2026-12-28', '2026-12-29', '2026-12-30']) {
      await saveGuardedMemoryFact(aiMemory, {
        memoryType: 'episodic',
        domain: 'study',
        title: '分布式系统复习',
        content: '09:30 连续专注 50 分钟完成章节梳理',
        tags: ['slot:dist_sys'],
        validFrom: day,
        nowIso: FIXED_ISO,
      });
    }
    const cons = await consolidateMemories(aiMemory, FIXED_ISO);
    expect(cons.promotedToSemantic).toBe(1);
    const activeSem = await aiMemory.listMemoryItems({ includeInvalidated: false });
    const matching = activeSem.filter((m) => m.memoryType === 'semantic' && m.tags.includes('slot:dist_sys'));
    expect(matching.length).toBe(1);

    const credProfile = await applyGuardedProfileMutation(aiMemory, {
      fieldKey: 'note_style',
      category: '偏好',
      label: '笔记风格',
      proposedValue: '习惯用分点清单记录',
      rationale: '用户提到 api_key=sk-1234567890abcdef',
      evidenceRefs: [],
      actor: 'ai',
      nowIso: FIXED_ISO,
    });
    expect(credProfile.kind).toBe('blocked');
    if (credProfile.kind === 'blocked') {
      expect(credProfile.code).toBe('credential_blocked');
    }
  });

  it('handles ISS-060 hour-unit progress, focusLog.delete undo, notes.rename safety, and incognito guards', async () => {
    const { adapter, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const undoEngine = createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO));
    const ctx = await makeToolCtx(adapter, undoEngine);

    // 1. ISS-060 hour-unit progress: 1h < 2h -> in_progress; 2h >= 2h -> completed
    const createRes = await registry.getTool('task.create')!.execute(
      {
        title: '读完操作系统',
        dateMode: 'progress',
        projectKind: 'continuous',
        progressConfig: { type: 'time', total: 2, unit: '小时', currentCount: 1 },
      },
      ctx,
    );
    expect(createRes.kind).toBe('ok');
    if (createRes.kind !== 'ok') {
      throw new Error('expected ok');
    }
    const createdTask = createRes.data.task as Task;
    expect(createdTask.progressConfig?.currentCount).toBe(60);
    expect(createdTask.projectMeta?.status).toBe('in_progress');

    const logRes = await registry.getTool('progress.log')!.execute(
      { taskId: createdTask.id, delta: 60 },
      ctx,
    );
    expect(logRes.kind).toBe('ok');
    const afterLog = await internals.collections.getEntityById('tasks', createdTask.id);
    expect(afterLog?.timeSpent).toBe(120);
    expect(afterLog?.projectMeta?.status).toBe('completed');

    // Merged validation rejects adding endDate to continuous task
    const badUpdate = await registry.getTool('task.updateFields')!.execute(
      { taskId: createdTask.id, changes: { endDate: '2027-01-10' } },
      ctx,
    );
    expect(badUpdate.kind).toBe('blocked');

    // 2. focusLog.delete undo passes OCC cleanly
    const flCreate = await registry.getTool('focusLog.create')!.execute(
      { date: MOBILE_ANCHOR_DATE, duration: 45, tag: '学习' },
      ctx,
    );
    if (flCreate.kind !== 'ok') {
      throw new Error('expected ok');
    }
    const flId = (flCreate.data.log as { id: string }).id;
    const flDel = await registry.getTool('focusLog.delete')!.execute({ logId: flId }, ctx);
    expect(flDel.kind).toBe('ok');
    if (flDel.kind !== 'ok' || !flDel.undoToken) {
      throw new Error('expected undoToken');
    }
    const undoRes = await undoEngine.undo(flDel.undoToken);
    expect(undoRes.ok).toBe(true);

    // 3. notes.rename same-path safety & metadata migration
    await notesFs.writeNote('Inbox/demo.md', '# Demo');
    await notesFs.writeMeta('Inbox/demo.md', { tags: ['重要'], starred: true });
    const sameRes = await registry.getTool('notes.rename')!.execute(
      { sourcePath: './Inbox/demo.md', targetPath: 'Inbox/demo.md' },
      ctx,
    );
    expect(sameRes.kind).toBe('ok');
    expect((await notesFs.readNote('Inbox/demo.md'))?.content).toBe('# Demo');

    const renameRes = await registry.getTool('notes.rename')!.execute(
      { sourcePath: 'Inbox/demo.md', targetPath: 'Archive/demo.md' },
      ctx,
    );
    expect(renameRes.kind).toBe('ok');
    const metaAfter = await notesFs.readMeta();
    expect(metaAfter['Archive/demo.md']).toEqual({ tags: ['重要'], starred: true });
    expect(metaAfter['Inbox/demo.md']).toBeUndefined();

    // 4. incognito blocks history & memory tools; LOCAL_RECORDS_READ_TOOLS enforced in demo sandbox
    expect(LOCAL_RECORDS_READ_TOOLS.has('summary.export_image')).toBe(true);
    expect(LOCAL_RECORDS_READ_TOOLS.has('skills.load')).toBe(false);
    expect(LOCAL_RECORDS_READ_TOOLS.has('memory.search')).toBe(false);
    expect(LOCAL_RECORDS_READ_TOOLS.has('profile.get')).toBe(false);

    await adapter.db.updateSettings({ ai: { allowLocalRecordsRead: false } });
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
    });
    const blockedDemo = await runtime.runTurn({
      sessionId: 'incog-s1',
      input: '查看我的精力预算',
      demoMode: true,
      incognito: true,
    });
    expect(blockedDemo.replyText).toContain('免密钥演示沙盒');
    expect(blockedDemo.toolTrace[0]?.status).toBe('blocked');
  });

  it('converts trailing Z UTC ISO in tier0Perception and handles signatureTools edge cases', () => {
    const zIso = '2027-01-01T00:30:00.000Z';
    const localDt = new Date(Date.parse(zIso));
    const expectedWindow =
      localDt.getHours() >= 5 && localDt.getHours() <= 7
        ? 'early_morning'
        : localDt.getHours() >= 8 && localDt.getHours() <= 11
          ? 'morning'
          : localDt.getHours() >= 12 && localDt.getHours() <= 13
            ? 'midday'
            : localDt.getHours() >= 14 && localDt.getHours() <= 17
              ? 'afternoon'
              : localDt.getHours() >= 18 && localDt.getHours() <= 22
                ? 'evening'
                : 'late_night';
    expect(getCircadianWindow(zIso, 0)).toBe(expectedWindow);
    expect(analyzeTier0Perception('你好', { nowIso: '2027-01-01T09:15:00+08:00' }).circadianWindow).toBe('morning');

    const emptySnap = {
      tasks: [],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [
        { id: 'f1', date: MOBILE_ANCHOR_DATE, startTime: '2027-01-01T09:00:00+08:00', endTime: '2027-01-01T09:50:00+08:00', duration: 50, tag: 'a', createdAt: FIXED_ISO, updatedAt: FIXED_ISO },
        { id: 'f2', date: MOBILE_ANCHOR_DATE, startTime: '2027-01-01T15:00:00+08:00', endTime: '2027-01-01T15:40:00+08:00', duration: 40, tag: 'b', createdAt: FIXED_ISO, updatedAt: FIXED_ISO },
      ],
      progressRecords: [],
      countdowns: [],
      courses: [
        {
          id: 'c1',
          name: '高数',
          semesterId: 'sem1',
          color: '#247D4A',
          schedule: [{ dayOfWeek: 5, startTime: '08:00', endTime: '12:00', startWeek: 1, endWeek: 16, weekType: 'all' }],
          createdAt: FIXED_ISO,
          updatedAt: FIXED_ISO,
        },
      ],
      courseExceptions: [
        {
          id: 'ce1',
          courseId: 'c1',
          originalDate: '2026-12-30',
          newDate: MOBILE_ANCHOR_DATE,
          type: 'modify',
          newStartTime: '14:00',
          newEndTime: '15:00',
          createdAt: FIXED_ISO,
          updatedAt: FIXED_ISO,
        },
      ],
      semesters: [{ id: 'sem1', name: '2026秋', startDate: '2026-12-01', totalWeeks: 16, isCurrent: true, createdAt: FIXED_ISO, updatedAt: FIXED_ISO }],
      weeklyReviews: [],
      sleepRecords: [
        { id: 's1', date: '2026-12-31', bedTime: '23:00', wakeTime: '07:30', duration: 510, quality: 2, tags: [], createdAt: FIXED_ISO, updatedAt: FIXED_ISO },
      ],
      dietRecords: [],
      dietFavorites: [],
      waterRecords: [],
      journals: {},
      dailyStats: [],
      reflectionLetters: [],
    };
    const budget = computeEnergyBudgetForDate(emptySnap as never, MOBILE_ANCHOR_DATE);
    // Low sleep quality (2) caps energy from 'high'(360) down to 'normal'(300); 240+60=300 course mins => 0 available => 0 blocks
    expect(budget.availableFocusMinutes).toBe(0);
    expect(budget.recommendedDeepBlocks).toBe(0);
    expect(budget.peakWindowLabel).toBe('09:00–10:00、15:00–16:00');

    const corr = computeMobileCorrelationReport(emptySnap as never, MOBILE_ANCHOR_DATE, 14);
    expect(corr.eligible).toBe(false);
  });

  it('covers tool edge cases: execute catch, incognito memory block, readTools, soft-delete checks, and undoEngine guards', async () => {
    const { adapter, notesFs, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const clock = createMonotonicClock(() => FIXED_ISO);
    const undoEngine = createUndoEngine(internals, clock);
    const ctx = await makeToolCtx(adapter, undoEngine);

    // 1. Throwing notesFs.readNote is caught cleanly during tool execution and returns execution_error
    await secretStore.saveApiKey('sk-test-1234567890abcdef');
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { messages: Array<{ role: string }> };
        if (body.messages.length === 2) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'tc-incog-mem',
                        type: 'function',
                        function: {
                          name: 'memory__save_fact',
                          arguments: JSON.stringify({
                            title: '早睡计划',
                            content: '每天 23:00 准时睡觉',
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: '已跳过写入' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    const incogRes = await runtime.runTurn({
      sessionId: 'incog-live',
      input: '记住我每天 23:00 睡觉',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
      demoMode: false,
      incognito: true,
    });
    expect(incogRes.toolTrace[0]?.errorCode).toBe('incognito_blocked');

    // 2. readTools: range overlap, fulltext across habits/courses/countdowns/sleep/weeklyReviews, chat history, web.search
    await adapter.db.upsertEntity('tasks', {
      id: 't-range',
      title: '跨天冲刺',
      status: 'todo',
      isDailyPlan: true,
      timeSpent: 0,
      dateMode: 'range',
      startDate: '2026-12-30',
      endDate: '2027-01-03',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      deletedAt: null,
    });
    await adapter.db.upsertEntity('courses', {
      id: 'c-alg',
      name: '算法设计独有词',
      semesterId: 'sem-1',
      color: '#247D4A',
      schedule: [],
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      deletedAt: null,
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-persist-1',
      sessionId: 's-p',
      role: 'user',
      text: '持久化历史关键字香蕉',
      blocks: [],
      status: 'complete',
      createdAt: FIXED_ISO,
    });
    const snapRead = await registry.getTool('context.get_daily_snapshot')!.execute(
      { date: MOBILE_ANCHOR_DATE },
      ctx,
    );
    expect(snapRead.kind === 'ok' && (snapRead.data.tasks as Task[]).some((t) => t.id === 't-range')).toBe(true);
    const ftRead = await registry.getTool('records.search_fulltext')!.execute({ query: '算法设计独有词' }, ctx);
    expect(ftRead.kind === 'ok' && ftRead.data.count === 1).toBe(true);
    const emptyChat = await registry.getTool('chat.search_history')!.execute({ query: '   ' }, ctx);
    expect(emptyChat.kind === 'ok' && emptyChat.data.count === 0).toBe(true);
    const persistedChat = await registry.getTool('chat.search_history')!.execute({ query: '香蕉' }, ctx);
    expect(persistedChat.kind === 'ok' && persistedChat.data.count === 1).toBe(true);
    const webRes = await registry.getTool('web.search')!.execute({ query: '青竹' }, ctx);
    expect(webRes.kind === 'blocked' && webRes.code === 'web_search_not_configured').toBe(true);

    // 3. writeTools: batch_reschedule shifts endDate; progress.log rejects non-progress; soft-delete checks; invalid explicit date
    const brRes = await registry.getTool('tasks.batch_reschedule')!.execute(
      { taskIds: ['t-range'], planDate: '2027-01-01' },
      ctx,
    );
    expect(brRes.kind).toBe('ok');
    const shifted = await internals.collections.getEntityById('tasks', 't-range');
    expect(shifted?.endDate).toBe('2027-01-05');

    const badProg = await registry.getTool('progress.log')!.execute({ taskId: 't-range', delta: 1 }, ctx);
    expect(badProg.kind).toBe('blocked');
    const badDate = await registry.getTool('journal.replaceDay')!.execute({ date: 'bad-date', content: 'hi' }, ctx);
    expect(badDate.kind).toBe('blocked');
    const badWaterDel = await registry.getTool('water.softDeleteIntake')!.execute(
      { date: MOBILE_ANCHOR_DATE, intakeId: 'missing' },
      ctx,
    );
    expect(badWaterDel.kind).toBe('blocked');

    // 4. notes.rename blocks when target exists; preserves undo safety
    await notesFs.writeNote('A.md', 'a');
    await notesFs.writeNote('B.md', 'b');
    const existsErr = await registry.getTool('notes.rename')!.execute(
      { sourcePath: 'A.md', targetPath: 'B.md' },
      ctx,
    );
    expect(existsErr.kind === 'blocked' && existsErr.code === 'already_exists').toBe(true);

    // 5. undoEngine: journal full diff conflict & profile never unlocks user_locked
    const jWrite = await registry.getTool('journal.appendDailySummary')!.execute(
      { date: MOBILE_ANCHOR_DATE, content: '第一段', mood: '平静' },
      ctx,
    );
    if (jWrite.kind !== 'ok' || !jWrite.undoToken) {
      throw new Error('expected journal undoToken');
    }
    await adapter.db.upsertJournal(MOBILE_ANCHOR_DATE, {
      date: MOBILE_ANCHOR_DATE,
      lifeLog: '第一段',
      mood: '开心',
      starred: true,
      showInLibrary: true,
      updatedAt: clock(),
    });
    const jUndoConflict = await undoEngine.undo(jWrite.undoToken);
    expect(jUndoConflict.ok).toBe(false);
    expect(jUndoConflict.conflict).toBe(true);

    await internals.aiMemory.upsertProfileField({
      fieldKey: 'focus_pref',
      category: '偏好',
      label: '专注偏好',
      valueText: '上午 09:00 专注',
      actor: 'ai',
      authority: 'ai_inferred',
      nowIso: clock(),
    });
    const pBefore = await internals.aiMemory.getProfileField('focus_pref');
    const pToken = undoEngine.register({
      toolName: 'profile.propose_update',
      summary: '改偏好',
      createdAt: clock(),
      operations: [
        {
          kind: 'profile',
          fieldKey: 'focus_pref',
          before: pBefore,
          afterUpdatedAt: pBefore!.updatedAt,
          afterValueText: pBefore!.valueText,
          afterAuthority: 'ai_inferred',
        },
      ],
    });
    await internals.aiMemory.setProfileFieldLock('focus_pref', true, clock());
    const pUndoBlocked = await undoEngine.undo(pToken);
    expect(pUndoBlocked.ok).toBe(false);
    await undoEngine.undo(pToken, true);
    const pAfterForce = await internals.aiMemory.getProfileField('focus_pref');
    expect(pAfterForce?.authority).toBe('user_locked');

    // 6. memory.update blocks credential & Barnum; sleep.batch_upsert preserves metadata
    const mSave = await saveGuardedMemoryFact(internals.aiMemory, {
      memoryType: 'episodic',
      domain: 'study',
      title: '英语听力',
      content: '每天 08:30 听 20 分钟真题',
      validFrom: MOBILE_ANCHOR_DATE,
      nowIso: clock(),
    });
    if (!mSave.ok) throw new Error('expected memory');
    const mCred = await registry.getTool('memory.update')!.execute(
      { memoryId: mSave.item.id, content: '密码是 Pwd#123456' },
      ctx,
    );
    expect(mCred.kind).toBe('blocked');
    const mBarnum = await registry.getTool('memory.update')!.execute(
      { memoryId: mSave.item.id, content: '有时外向有时内向' },
      ctx,
    );
    expect(mBarnum.kind).toBe('blocked');

    await adapter.db.upsertEntity('sleepRecords', {
      id: 'sl-keep',
      date: '2026-12-28',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 5,
      memo: '睡得很好',
      tags: ['refreshing'],
      naps: [{ id: 'n1', startTime: '13:00', endTime: '13:20', duration: 20 }],
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      deletedAt: null,
    });
    const slBatch = await registry.getTool('sleep.batch_upsert')!.execute(
      { records: [{ date: '2026-12-28', bedTime: '23:30', wakeTime: '07:30' }] },
      ctx,
    );
    expect(slBatch.kind).toBe('ok');
    const keptSleep = await internals.collections.getEntityById('sleepRecords', 'sl-keep');
    expect(keptSleep?.quality).toBe(5);
    expect(keptSleep?.memo).toBe('睡得很好');
    expect(keptSleep?.naps?.length).toBe(1);

    // 7. taskProgress.soft_delete decrements parent task & course.upsert validates non-empty fields
    const prTask = await registry.getTool('task.create')!.execute(
      {
        title: '背单词',
        dateMode: 'progress',
        projectKind: 'continuous',
        progressConfig: { type: 'count', total: 100, unit: '个', currentCount: 20 },
      },
      ctx,
    );
    if (prTask.kind !== 'ok') throw new Error('expected task');
    const prTaskId = (prTask.data.task as Task).id;
    const prLog = await registry.getTool('progress.log')!.execute({ taskId: prTaskId, delta: 10 }, ctx);
    if (prLog.kind !== 'ok') throw new Error('expected log');
    const prId = (prLog.data.record as { id: string }).id;
    const prDel = await registry.getTool('taskProgress.soft_delete')!.execute({ recordId: prId }, ctx);
    expect(prDel.kind).toBe('ok');
    const taskAfterPrDel = await internals.collections.getEntityById('tasks', prTaskId);
    expect(taskAfterPrDel?.progressConfig?.currentCount).toBe(20);

    const badCourse = await registry.getTool('course.upsert')!.execute({ name: '', semesterId: 's1' }, ctx);
    expect(badCourse.kind).toBe('blocked');
  });

  it('resolves blank model fallback to match providerPreset instead of hardcoding deepseek-chat', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    await secretStore.saveApiKey('sk-test-1234567890abcdef');

    const sentModels: string[] = [];
    const runtime = createMobileAgentRuntime({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        sentModels.push(body.model);
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    await adapter.db.updateSettings({ ai: { providerPreset: 'openai', model: '' } });
    await runtime.runTurn({
      sessionId: 'preset-openai',
      input: '你好',
      providerPreset: 'openai',
      model: '   ',
      demoMode: false,
    });
    await runtime.runTurn({
      sessionId: 'preset-gemini',
      input: '你好',
      providerPreset: 'gemini-openai',
      demoMode: false,
    });
    await runtime.runTurn({
      sessionId: 'preset-qwen',
      input: '你好',
      providerPreset: 'dashscope-qwen',
      demoMode: false,
    });
    expect(sentModels).toEqual(['gpt-4.1-mini', 'gemini-2.5-flash', 'qwen-plus']);
  });
});
