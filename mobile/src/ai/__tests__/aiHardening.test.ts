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
  classifyWriteRisk,
  hasForbiddenIdentityArgModification,
  isDateKeyedArgLocked,
  LOCAL_RECORDS_READ_TOOLS,
  verifyExpectedVersions,
} from '../riskPolicyAndOcc';
import { computeEnergyBudgetForDate, computeMobileCorrelationReport } from '../signatureTools';
import {
  callOpenAiCompatibleStep,
  createUtf8StreamDecoder,
  parseSseTextBuffer,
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
    expect(deltas.join('')).toBe('前置隐藏');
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

  it('R2-A01: web.search falls back to globalThis.fetch with timeout and validates payload shape', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    await secretStore.saveWebSearchKey('tvly-test-key-123456');
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const undoEngine = createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO));
    const ctx = {
      ...(await makeToolCtx(adapter, undoEngine)),
      webSearchKey: 'tvly-test-key-123456',
      fetchImpl: undefined,
    };

    const origFetch = globalThis.fetch;
    let seenSignal: AbortSignal | undefined;
    try {
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        seenSignal = init?.signal ?? undefined;
        return new Response(JSON.stringify(['not-a-record']), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const badShape = await registry.getTool('web.search')!.execute({ query: '青竹' }, ctx);
      expect(badShape.kind).toBe('blocked');
      expect(badShape.kind === 'blocked' && badShape.code).toBe('web_search_failed');
      expect(seenSignal).toBeInstanceOf(AbortSignal);

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            answer: '检索答案',
            results: [
              null,
              { title: '官网', url: 'https://qingzhuapp.cn', content: '青竹介绍' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch;

      const okRes = await registry.getTool('web.search')!.execute({ query: '青竹' }, ctx);
      expect(okRes.kind).toBe('ok');
      if (okRes.kind === 'ok') {
        expect(okRes.data.answer).toBe('检索答案');
        expect((okRes.data.citations as unknown[]).length).toBe(1);
      }
    } finally {
      globalThis.fetch = origFetch;
    }

    // Runtime forwards fetchImpl fallback even when deps.fetchImpl is omitted
    await secretStore.saveApiKey('sk-test-1234567890abcdef');
    const origFetch2 = globalThis.fetch;
    let calledGlobal = false;
    try {
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('tavily.com')) {
          calledGlobal = true;
          return new Response(JSON.stringify({ answer: 'ok', results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (!calledGlobal) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'tc-web-global',
                        type: 'function',
                        function: { name: 'web__search', arguments: JSON.stringify({ query: '测试' }) },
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
          JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'done' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const runtime = createMobileAgentRuntime({
        internals,
        anchorDate: MOBILE_ANCHOR_DATE,
        now: () => FIXED_ISO,
      });
      await runtime.runTurn({
        sessionId: 'r2-a01-rt',
        input: '搜一下',
        providerPreset: 'openai',
        model: 'gpt-4o-mini',
        demoMode: false,
      });
      expect(calledGlobal).toBe(true);
    } finally {
      globalThis.fetch = origFetch2;
    }
  });

  it('R2-A02 & R2-A03: hardens settings risk tier, diet guard, identity keys, export_image, and applyModifiedArgs schema filtering', async () => {
    const highRiskAiKeys = [
      'allowWellnessWrites',
      'allowLocalRecordsRead',
      'notesReadOnly',
      'autoLowRiskWrites',
      'enableWebSearch',
      'outboundPolicy',
      'externalFocusDeferralPolicy',
    ] as const;
    for (const key of highRiskAiKeys) {
      expect(
        classifyWriteRisk({
          toolName: 'settings.update_public',
          args: { patch: { ai: { [key]: true } } },
        }),
      ).toBe('tier_b');
    }
    expect(
      classifyWriteRisk({
        toolName: 'settings.update_public',
        args: { patch: { focus: { lock: true } } },
      }),
    ).toBe('tier_b');

    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    await adapter.db.updateSettings({ ai: { allowWellnessWrites: false } });
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));
    const dietBlocked = await registry.getTool('settings.update_public')!.execute(
      { patch: { diet: { dailyWaterGoal: 2500 } } },
      ctx,
    );
    expect(dietBlocked.kind).toBe('blocked');
    expect(dietBlocked.kind === 'blocked' && dietBlocked.code).toBe('wellness_write_blocked');

    // R2-A03 identity args & export_image & schema allowlist
    for (const key of ['logId', 'reviewId', 'dirPath'] as const) {
      const draft: AgentPendingActionDraft = {
        toolCallId: `tc-${key}`,
        toolName: 'custom.tool',
        riskTier: 'tier_b',
        label: 't',
        summary: 's',
        args: { [key]: 'orig-1', items: [{ [key]: 'nested-1' }] },
        expectedVersions: [],
        idempotencyKey: `idem-${key}`,
      };
      expect(hasForbiddenIdentityArgModification(draft, { [key]: 'evil' })).toBe(true);
      expect(hasForbiddenIdentityArgModification(draft, { items: [{ [key]: 'evil' }] })).toBe(true);
    }

    const exportDraft: AgentPendingActionDraft = {
      toolCallId: 'tc-exp',
      toolName: 'summary.export_image',
      riskTier: 'tier_b',
      label: '导出',
      summary: '导出',
      args: { template: 'daily', date: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: 'idem-exp-img',
    };
    expect(hasForbiddenIdentityArgModification(exportDraft, { template: 'weekly' })).toBe(true);
    expect(applyModifiedArgs({ template: 'daily' }, { template: 'weekly' }, 'summary.export_image')).toEqual({
      template: 'daily',
    });

    const nestedDraft: AgentPendingActionDraft = {
      toolCallId: 'tc-nested',
      toolName: 'task.updateFields',
      riskTier: 'tier_b',
      label: '更新任务',
      summary: '更新',
      args: { taskId: 't-1', changes: { title: '旧' } },
      expectedVersions: [],
      idempotencyKey: 'idem-nested',
    };
    expect(hasForbiddenIdentityArgModification(nestedDraft, { changes: 'bad' })).toBe(true);
    expect(hasForbiddenIdentityArgModification(nestedDraft, { changes: [] })).toBe(true);

    const filtered = applyModifiedArgs(
      { taskId: 't-1', title: '原标题', changes: { title: '原内层' } },
      { taskId: 't-evil', extraFlag: true, title: '新标题', changes: { badNested: 1 } },
      'task.updateFields',
    );
    expect(filtered.taskId).toBe('t-1');
    expect(filtered.extraFlag).toBeUndefined();
    expect(filtered.title).toBe('新标题');
    expect(filtered.changes).toEqual({ title: '原内层' });
  });

  it('R2-A04: filters restricted and credential memories/profiles/proposals in readTools and memory tail', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const { aiMemory } = internals;
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    await aiMemory.upsertProfileField({
      fieldKey: 'ok_field',
      category: '偏好',
      label: '作息',
      valueText: '每天 07:30 起床',
      actor: 'user',
      authority: 'user_locked',
      privacyLevel: 'standard',
      nowIso: FIXED_ISO,
    });
    await aiMemory.upsertProfileField({
      fieldKey: 'local_secret_field',
      category: '私密',
      label: '本地笔记',
      valueText: '仅本地可见 08:00',
      actor: 'user',
      authority: 'user_locked',
      privacyLevel: 'local_only',
      nowIso: FIXED_ISO,
    });
    await aiMemory.proposeProfileRevision({
      fieldKey: 'local_secret_field',
      currentValue: '仅本地可见 08:00',
      proposedValue: '改为 09:00',
      rationale: '测试过滤',
      evidenceRefs: [],
      confidence: 0.9,
      nowIso: FIXED_ISO,
    });
    await aiMemory.proposeProfileRevision({
      fieldKey: 'ok_field',
      currentValue: '每天 07:30 起床',
      proposedValue: 'api_key=sk-1234567890abcdef',
      rationale: '含密钥建议',
      evidenceRefs: [],
      confidence: 0.9,
      nowIso: FIXED_ISO,
    });
    await aiMemory.addMemoryItem({
      memoryType: 'semantic',
      domain: 'commitment',
      title: '私密约定',
      content: '每天 22:00 记录账单',
      segmentedText: '私密约定',
      tags: ['commitment'],
      validFrom: MOBILE_ANCHOR_DATE,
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
      privacyLevel: 'local_only',
      provenance: [],
      actor: 'user',
    });
    await aiMemory.addMemoryItem({
      memoryType: 'semantic',
      domain: 'commitment',
      title: '密码承诺',
      content: '每天检查 password=MySecret1234',
      segmentedText: '密码承诺',
      tags: ['commitment'],
      validFrom: MOBILE_ANCHOR_DATE,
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
      privacyLevel: 'standard',
      provenance: [],
      actor: 'user',
    });
    await aiMemory.addMemoryItem({
      memoryType: 'semantic',
      domain: 'commitment',
      title: '空泛承诺',
      content: '有时外向有时内向',
      segmentedText: '空泛承诺',
      tags: ['commitment'],
      validFrom: MOBILE_ANCHOR_DATE,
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
      privacyLevel: 'standard',
      provenance: [],
      actor: 'user',
    });
    await aiMemory.addMemoryItem({
      memoryType: 'semantic',
      domain: 'commitment',
      title: '正常早睡承诺',
      content: '每天 23:00 放下手机睡觉',
      segmentedText: '正常早睡承诺',
      tags: ['commitment'],
      validFrom: MOBILE_ANCHOR_DATE,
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
      privacyLevel: 'standard',
      provenance: [],
      actor: 'user',
    });

    const profileRes = await registry.getTool('profile.get')!.execute({}, ctx);
    expect(profileRes.kind).toBe('ok');
    if (profileRes.kind === 'ok') {
      expect((profileRes.data.fields as Array<{ fieldKey: string }>).map((f) => f.fieldKey)).toEqual(['ok_field']);
      expect((profileRes.data.pendingProposals as unknown[]).length).toBe(0);
    }

    const memSearch = await registry.getTool('memory.search')!.execute({}, ctx);
    expect(memSearch.kind).toBe('ok');
    if (memSearch.kind === 'ok') {
      const titles = (memSearch.data.items as Array<{ title: string }>).map((m) => m.title);
      expect(titles).not.toContain('私密约定');
      expect(titles).not.toContain('密码承诺');
    }

    const commRes = await registry.getTool('memory.list_commitments')!.execute({}, ctx);
    expect(commRes.kind).toBe('ok');
    if (commRes.kind === 'ok') {
      const titles = (commRes.data.commitments as Array<{ title: string }>).map((c) => c.title);
      expect(titles).not.toContain('私密约定');
      expect(titles).not.toContain('密码承诺');
      expect(titles).toContain('正常早睡承诺');
    }

    const tail = await buildMemoryTailContext(aiMemory, '承诺', MOBILE_ANCHOR_DATE);
    expect(tail).not.toContain('私密约定');
    expect(tail).not.toContain('密码承诺');
    expect(tail).not.toContain('空泛承诺');
    expect(tail).toContain('正常早睡承诺');
  });

  it('R2-A06 & R2-A07: handles multi-pipe DSML, bare invoke, think resume, split CRLF, multi-line data, UTF-8 EOF, interleaved tool_calls, and JSON error objects', async () => {
    const codec = { encodeDots: true, toWireName: (n: string) => n, toCanonicalName: (n: string) => n };

    // 1. Multi-pipe DSML & bare <invoke split across chunks
    const dsmlDeltas: string[] = [];
    parseSseTextBuffer(
      'data: {"choices":[{"delta":{"content":"A<｜"}}]}\n\n'
      + 'data: {"choices":[{"delta":{"content":"｜dsml｜invoke name=\\"x\\">"}}]}\n\n',
      codec,
      { onTextDelta: (c) => dsmlDeltas.push(c) },
    );
    expect(dsmlDeltas.join('')).toBe('A');

    const pipeToolDeltas: string[] = [];
    parseSseTextBuffer(
      'data: {"choices":[{"delta":{"content":"B<||tool_call>secret"}}]}\n\n',
      codec,
      { onTextDelta: (c) => pipeToolDeltas.push(c) },
    );
    expect(pipeToolDeltas.join('')).toBe('B');

    const invokeDeltas: string[] = [];
    parseSseTextBuffer(
      'data: {"choices":[{"delta":{"content":"C<in"}}]}\n\n'
      + 'data: {"choices":[{"delta":{"content":"voke>secret"}}]}\n\n',
      codec,
      { onTextDelta: (c) => invokeDeltas.push(c) },
    );
    expect(invokeDeltas.join('')).toBe('C');

    // 2. <think>...</think> split across chunks resumes visible streaming
    const thinkDeltas: string[] = [];
    parseSseTextBuffer(
      'data: {"choices":[{"delta":{"content":"前<thi"}}]}\n\n'
      + 'data: {"choices":[{"delta":{"content":"nk>内部推理</thi"}}]}\n\n'
      + 'data: {"choices":[{"delta":{"content":"nk>后"}}]}\n\n',
      codec,
      { onTextDelta: (c) => thinkDeltas.push(c) },
    );
    expect(thinkDeltas.join('')).toBe('前后');

    // 3. Incomplete multi-line data JSON is NOT prematurely flushed when next line starts with '{'
    const multiLineRes = parseSseTextBuffer(
      'data: {"choices":[{"delta":\n'
      + 'data: {"content":"多行成功"}}]}\n\n',
      codec,
    );
    expect(multiLineRes.text).toBe('多行成功');

    // 4. Split \r + \n across ReadableStream chunks does NOT emit bogus blank line mid-event
    const encoder = new TextEncoder();
    const streamChunks = [
      encoder.encode('data: {"choices":[{"delta":\r'),
      encoder.encode('\ndata: {"content":"CR切分"}}]}\r\n\r\n'),
    ];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of streamChunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const crRes = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test-1234567890abcdef',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () =>
        new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    });
    expect(crRes.ok).toBe(true);
    expect(crRes.text).toBe('CR切分');

    // 5. UTF-8 decoder preserves trailing ASCII after truncated multi-byte sequence on EOF
    const utf8 = createUtf8StreamDecoder();
    expect(utf8.decode(new Uint8Array([0xe4, 0x41]), false)).toBe('\ufffdA');
    expect(utf8.decode(new Uint8Array([0xf0, 0x9f, 0x42]), false)).toBe('\ufffdB');

    // 6. Interleaved tool_calls without index reuse existing entry by matching id
    const interleaved = parseSseTextBuffer(
      'data: {"choices":[{"delta":{"tool_calls":[{"id":"c1","function":{"name":"records__query","arguments":"{\\"col"}}]}}]}\n\n'
      + 'data: {"choices":[{"delta":{"tool_calls":[{"id":"c2","function":{"name":"profile__get","arguments":"{}"}}]}}]}\n\n'
      + 'data: {"choices":[{"delta":{"tool_calls":[{"id":"c1","function":{"arguments":"lection\\":\\"tasks\\"}"}}]}}]}\n\n',
      codec,
    );
    expect(interleaved.toolCalls.length).toBe(2);
    expect(interleaved.toolCalls[0]?.argumentsRaw).toBe('{"collection":"tasks"}');
    expect(interleaved.toolCalls[1]?.id).toBe('c2');

    // 7. Non-streaming JSON error object throws error.message
    const errRes = await callOpenAiCompatibleStep({
      providerPreset: 'openai',
      apiKey: 'sk-test-1234567890abcdef',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: '上游额度不足' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.error?.message).toContain('上游额度不足');
  });

  it('R2-A08, R2-A09 & R2-A12: approval state guards, offset-preserving clock, activeDate fallback, web.search tier_b, and OCC refs', async () => {
    // R2-A09 monotonic clock preserves explicit offset suffix
    const clock = createMonotonicClock(() => '2027-01-01T12:00:00.000+08:00');
    expect(clock()).toBe('2027-01-01T12:00:00.000+08:00');
    expect(clock()).toBe('2027-01-01T12:00:00.001+08:00');

    const { adapter, secretStore, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const lateNightIso = '2027-01-01T01:00:00.000+08:00';
    await adapter.db.updateSettings({ schedule: { dayStartHour: 4 } });
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => lateNightIso,
    });

    // Demo turn sanitizes invalid activeDate and persists activeDate & incognito flag in stateJson
    const demoTurn = await runtime.runTurn({
      sessionId: 'r2-a09-s',
      input: '创建任务待确认',
      activeDate: 'invalid-date',
      incognito: false,
      demoMode: true,
    });
    const pendingRow = await internals.aiMemory.getPendingRun(demoTurn.runId);
    const parsedState = JSON.parse(pendingRow!.stateJson) as { activeDate: string; incognito: boolean };
    expect(parsedState.activeDate).toBe('2026-12-31');
    expect(parsedState.incognito).toBe(false);

    // R4-A01: incognito demo pending runs stay strictly in memory (never written to SQLite)
    const incogDemoTurn = await runtime.runTurn({
      sessionId: 'r2-a09-incog',
      input: '无痕待确认任务',
      activeDate: 'invalid-date',
      incognito: true,
      demoMode: true,
    });
    expect(await internals.aiMemory.getPendingRun(incogDemoTurn.runId)).toBeNull();
    expect(await runtime.listPendingRuns()).toEqual(
      expect.arrayContaining([expect.objectContaining({ runId: demoTurn.runId })]),
    );
    expect((await runtime.listPendingRuns()).some((r) => r.runId === incogDemoTurn.runId)).toBe(false);

    // R2-A08 empty selectedActions returns no_actions_selected without transitioning
    const emptySel = await runtime.resumePending({
      runId: demoTurn.runId,
      approvedToolCallIds: [],
    });
    expect(emptySel.ok).toBe(false);
    expect(emptySel.error?.code).toBe('no_actions_selected');
    expect((await internals.aiMemory.getPendingRun(demoTurn.runId))?.status).toBe('awaiting_approval');

    // R2-A08 recoverable invalid_args keeps status awaiting_approval so user can retry
    const action = demoTurn.pendingActions![0];
    const badRange = await runtime.resumePending({
      runId: demoTurn.runId,
      approvedToolCallIds: [action.toolCallId],
      modifiedArgsByToolCallId: {
        [action.toolCallId]: { startDate: '2027-01-10', endDate: '2027-01-05' },
      },
    });
    expect(badRange.ok).toBe(false);
    expect(badRange.status).toBe('error');
    expect((await internals.aiMemory.getPendingRun(demoTurn.runId))?.status).toBe('awaiting_approval');

    // R2-A08 rejectPending while resumePending is in flight
    const [resumePromise, rejectRes] = await Promise.all([
      runtime.resumePending({ runId: demoTurn.runId, approvedToolCallIds: [action.toolCallId] }),
      runtime.rejectPending(demoTurn.runId),
    ]);
    expect(resumePromise.ok).toBe(true);
    expect(rejectRes.ok).toBe(false);

    // R2-A09 resumePending falls back to resolveLogicalToday(nowIso, dayStartHour) when activeDate is missing
    await internals.aiMemory.savePendingRun({
      runId: 'run-daystart-fallback',
      sessionId: 's-ds',
      assistantMessageId: 'm-ds',
      stateJson: {
        pendingActions: [
          {
            toolCallId: 'tc-ds',
            toolName: 'task.create',
            riskTier: 'tier_b',
            label: '创建',
            summary: '创建任务',
            args: { title: '凌晨归属任务' },
            expectedVersions: [],
            idempotencyKey: 'idem-ds-fallback',
          },
        ],
      },
      expectedVersions: [],
      idempotencyKey: 'idem-ds-fallback',
      status: 'awaiting_approval',
      expiresAt: '2027-01-02T01:00:00.000+08:00',
      createdAt: lateNightIso,
      updatedAt: lateNightIso,
    });
    const dsRes = await runtime.resumePending({
      runId: 'run-daystart-fallback',
      approvedToolCallIds: ['tc-ds'],
    });
    expect(dsRes.ok).toBe(true);
    const allTasks = await internals.collections.listCollection('tasks', { includeDeleted: false });
    expect(allTasks.find((t) => t.title === '凌晨归属任务')?.planDate).toBe('2026-12-31');

    // R2-A12 web.search upgrades to tier_b under confirm-local & OCC refs for create_dir / sleep.batch_upsert / taskOccurrence.upsert
    await secretStore.saveApiKey('sk-test-1234567890abcdef');
    await adapter.db.updateSettings({ ai: { outboundPolicy: 'confirm-local', enableWebSearch: true } });
    await notesFs.writeNote('docs/README.md', '# existing');
    const rtConfirm = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: '',
                  tool_calls: [
                    {
                      id: 'tc-ws-confirm',
                      type: 'function',
                      function: { name: 'web__search', arguments: JSON.stringify({ query: '天气' }) },
                    },
                    {
                      id: 'tc-dir-occ',
                      type: 'function',
                      function: { name: 'notes__create_dir', arguments: JSON.stringify({ dirPath: 'docs' }) },
                    },
                    {
                      id: 'tc-occ-ref',
                      type: 'function',
                      function: {
                        name: 'taskOccurrence__upsert',
                        arguments: JSON.stringify({ taskId: 't-rec', occurrenceDate: MOBILE_ANCHOR_DATE }),
                      },
                    },
                    {
                      id: 'tc-sleep-occ',
                      type: 'function',
                      function: {
                        name: 'sleep__batch_upsert',
                        arguments: JSON.stringify({ records: [{ date: MOBILE_ANCHOR_DATE, bedTime: '23:00', wakeTime: '07:00' }] }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    const confirmTurn = await rtConfirm.runTurn({
      sessionId: 'r2-a12-s',
      input: '查天气',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
      demoMode: false,
    });
    expect(confirmTurn.status).toBe('awaiting_approval');
    expect(confirmTurn.pendingActions?.find((a) => a.toolName === 'web.search')?.riskTier).toBe('tier_b');
    const dirAction = confirmTurn.pendingActions?.find((a) => a.toolName === 'notes.create_dir');
    expect(dirAction?.expectedVersions[0]?.notePath).toBe('docs/README.md');
    expect(dirAction?.expectedVersions[0]?.expectedContentHash).toBeTruthy();
  });

  it('R2-A05, R2-A10, R2-A11: canonical occurrence id, sleep undo coalescing, notes trash meta, create_dir guard, and task/batch validation', async () => {
    const { adapter, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const undoEngine = createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO));
    const ctx = await makeToolCtx(adapter, undoEngine);

    // R2-A05 canonical taskOccurrence ID
    await adapter.db.upsertEntity('tasks', {
      id: 't-repeat',
      title: '每日复盘',
      status: 'todo',
      isDailyPlan: true,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: MOBILE_ANCHOR_DATE,
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      deletedAt: null,
    });
    const occRes = await registry.getTool('taskOccurrence.upsert')!.execute(
      { taskId: 't-repeat', occurrenceDate: MOBILE_ANCHOR_DATE, statusOverride: 'completed' },
      ctx,
    );
    expect(occRes.kind).toBe('ok');
    if (occRes.kind === 'ok') {
      expect((occRes.data.occurrence as { id: string }).id).toBe(`t-repeat:${MOBILE_ANCHOR_DATE}`);
    }

    // R2-A10 sleep.batch_upsert coalesces duplicate date undo ops
    const sleepBatch = await registry.getTool('sleep.batch_upsert')!.execute(
      {
        records: [
          { date: '2026-12-27', bedTime: '23:00', wakeTime: '07:00', quality: 3 },
          { date: '2026-12-27', bedTime: '23:30', wakeTime: '07:30', quality: 5 },
        ],
      },
      ctx,
    );
    expect(sleepBatch.kind).toBe('ok');
    if (sleepBatch.kind === 'ok' && sleepBatch.undoToken) {
      const entry = undoEngine.getEntry(sleepBatch.undoToken);
      expect(entry?.operations.length).toBe(1);
      const undoSleep = await undoEngine.undo(sleepBatch.undoToken);
      expect(undoSleep.ok).toBe(true);
    }

    // R2-A10 notes.soft_delete + restore preserves meta & notes.meta_set preserves omitted fields & create_dir blocks existing
    await notesFs.writeNote('Folder/README.md', '# existing');
    const dirDup = await registry.getTool('notes.create_dir')!.execute({ dirPath: 'Folder' }, ctx);
    expect(dirDup.kind === 'blocked' && dirDup.code === 'already_exists').toBe(true);

    await notesFs.writeMeta('Folder/README.md', { tags: ['标签A'], starred: true });
    const metaPartial = await registry.getTool('notes.meta_set')!.execute(
      { relativePath: 'Folder/README.md', starred: false },
      ctx,
    );
    expect(metaPartial.kind).toBe('ok');
    expect((await notesFs.readMeta())['Folder/README.md']).toEqual({ tags: ['标签A'], starred: false });

    const delNote = await registry.getTool('notes.soft_delete')!.execute({ relativePath: 'Folder/README.md' }, ctx);
    expect(delNote.kind).toBe('ok');
    if (delNote.kind !== 'ok') throw new Error('expected ok');
    const trashId = delNote.data.trashId as string;
    const restoreNote = await registry.getTool('notes.restore')!.execute({ trashId }, ctx);
    expect(restoreNote.kind).toBe('ok');
    expect((await notesFs.readMeta())['Folder/README.md']).toEqual({ tags: ['标签A'], starred: false });
    if (restoreNote.kind === 'ok' && restoreNote.undoToken) {
      expect(undoEngine.getEntry(restoreNote.undoToken)?.operations.some((op) => op.kind === 'noteMeta')).toBe(true);
    }

    // R2-A11 task.create.validateArgs runs validateMergedTaskState & recurringRule cleanup on mode switch
    const badCreate = registry.getTool('task.create')!.validateArgs!({
      title: '缺配置进度任务',
      dateMode: 'progress',
    });
    expect(badCreate.ok).toBe(false);

    const recTaskRes = await registry.getTool('task.create')!.execute(
      {
        title: '每日阅读',
        dateMode: 'recurring',
        startDate: MOBILE_ANCHOR_DATE,
        recurringRule: { frequency: 'daily', interval: 1 },
      },
      ctx,
    );
    if (recTaskRes.kind !== 'ok') throw new Error('expected recurring task');
    const recTaskId = (recTaskRes.data.task as Task).id;
    const switchSingle = await registry.getTool('task.updateFields')!.execute(
      { taskId: recTaskId, changes: { dateMode: 'single' } },
      ctx,
    );
    expect(switchSingle.kind).toBe('ok');
    expect((await internals.collections.getEntityById('tasks', recTaskId))?.recurringRule).toBeUndefined();

    const badRuleOnSingle = await registry.getTool('task.create')!.execute(
      {
        title: '非法规则',
        dateMode: 'single',
        recurringRule: { frequency: 'daily', interval: 1 },
      },
      ctx,
    );
    expect(badRuleOnSingle.kind).toBe('blocked');

    // R2-A11 batch_update / batch_reschedule validateArgs, dedupe, planDate anchor, empty undo skip
    expect(registry.getTool('tasks.batch_update')!.validateArgs!({ taskIds: [], changes: { title: 'x' } }).ok).toBe(false);
    expect(registry.getTool('tasks.batch_reschedule')!.validateArgs!({ taskIds: ['a'], planDate: 'bad' }).ok).toBe(false);

    await adapter.db.upsertEntity('tasks', {
      id: 't-plan-anchor',
      title: '仅 planDate 跨天任务',
      status: 'todo',
      isDailyPlan: true,
      timeSpent: 0,
      planDate: '2027-01-01',
      endDate: '2027-01-04',
      dateMode: 'range',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      deletedAt: null,
    });
    const resched = await registry.getTool('tasks.batch_reschedule')!.execute(
      { taskIds: ['t-plan-anchor', 't-plan-anchor'], planDate: '2027-01-03' },
      ctx,
    );
    expect(resched.kind).toBe('ok');
    if (resched.kind === 'ok') {
      expect(resched.data.updatedIds).toEqual(['t-plan-anchor']);
    }
    expect((await internals.collections.getEntityById('tasks', 't-plan-anchor'))?.endDate).toBe('2027-01-06');

    const emptyResched = await registry.getTool('tasks.batch_reschedule')!.execute(
      { taskIds: ['missing-id'], planDate: '2027-01-03' },
      ctx,
    );
    expect(emptyResched.kind === 'ok' && emptyResched.undoToken).toBeUndefined();

    // R2-A11 taskProgress.set_status rejects invalid enum & non-progress task
    const badStatus = await registry.getTool('taskProgress.set_status')!.execute(
      { taskId: 't-plan-anchor', status: 'bogus' },
      ctx,
    );
    expect(badStatus.kind).toBe('blocked');
    const nonProgStatus = await registry.getTool('taskProgress.set_status')!.execute(
      { taskId: 't-plan-anchor', status: 'paused' },
      ctx,
    );
    expect(nonProgStatus.kind).toBe('blocked');
  });

  it('R2-A13: emits replace-final-reply on MAX_AGENT_STEPS fallback, filters cleared/excluded chat history, and handles past-only energy budget endDate', async () => {
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    await secretStore.saveApiKey('sk-test-1234567890abcdef');
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    // 1. MAX_AGENT_STEPS fallback emits replace-final-reply before done
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  content: '',
                  tool_calls: [
                    {
                      id: 'tc-loop',
                      type: 'function',
                      function: { name: 'settings__get_public', arguments: '{}' },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    const evKinds: string[] = [];
    const loopRes = await runtime.runTurn(
      { sessionId: 'max-steps', input: '一直调用工具', providerPreset: 'openai', model: 'gpt-4o-mini', demoMode: false },
      (ev) => evKinds.push(ev.kind),
    );
    expect(loopRes.status).toBe('completed');
    const replaceIdx = evKinds.lastIndexOf('replace-final-reply');
    const doneIdx = evKinds.lastIndexOf('done');
    expect(replaceIdx).toBeGreaterThanOrEqual(0);
    expect(replaceIdx).toBeLessThan(doneIdx);

    // 2. chat.search_history skips contextExcluded, session.contextClearedAt, malformed blocks, and deduplicates msg.text + block.text
    await adapter.db.upsertEntity('aiChatSessions', {
      id: 's-hist',
      title: '历史',
      source: 'ai-assistant',
      contextClearedAt: '2027-01-01T10:00:00.000Z',
      createdAt: '2027-01-01T08:00:00.000Z',
      updatedAt: '2027-01-01T10:00:00.000Z',
      archivedAt: null,
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-cleared',
      sessionId: 's-hist',
      role: 'user',
      text: '已清空口令橘子',
      blocks: [],
      status: 'complete',
      createdAt: '2027-01-01T09:00:00.000Z',
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-excluded',
      sessionId: 's-hist',
      role: 'user',
      text: '排除上下文橘子',
      blocks: [],
      status: 'complete',
      contextExcluded: true,
      createdAt: '2027-01-01T11:00:00.000Z',
    });
    await adapter.db.upsertEntity('aiChatMessages', {
      id: 'm-visible',
      sessionId: 's-hist',
      role: 'assistant',
      text: '保留橘子回复',
      blocks: [
        null as never,
        { kind: 'text', text: '保留橘子回复' },
      ],
      status: 'complete',
      createdAt: '2027-01-01T11:05:00.000Z',
    });
    const histRes = await registry.getTool('chat.search_history')!.execute({ query: '橘子' }, ctx);
    expect(histRes.kind).toBe('ok');
    if (histRes.kind === 'ok') {
      const hits = histRes.data.hits as Array<{ content: string }>;
      expect(hits.length).toBe(1);
      expect(hits[0]?.content).toBe('保留橘子回复');
    }

    // 3. planning.get_energy_budget defaults startDate = endDate when endDate < logicalToday
    const budgetRes = await registry.getTool('planning.get_energy_budget')!.execute(
      { endDate: '2026-12-25' },
      ctx,
    );
    expect(budgetRes.kind).toBe('ok');
    if (budgetRes.kind === 'ok') {
      expect(budgetRes.data.startDate).toBe('2026-12-25');
      expect(budgetRes.data.endDate).toBe('2026-12-25');
      expect(budgetRes.data.dayCount).toBe(1);
    }
  });
});
