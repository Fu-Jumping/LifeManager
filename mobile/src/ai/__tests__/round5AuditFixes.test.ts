import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import type {
  AgentPendingActionDraft,
  Habit,
  ReflectionLetter,
  Task,
  WeeklyReview,
} from '@/shared/desktopCore';
import type { ListMemoryItemsOptions } from '@/storage/aiMemoryRepository';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { consolidateMemories } from '../memoryEngine';
import { createMobileAgentRuntime } from '../mobileAgentRuntime';
import { computeIdempotencyKey } from '../riskPolicyAndOcc';
import {
  adaptToolSchemaForProvider,
  callOpenAiCompatibleStep,
  parseSseTextBuffer,
  stripInternalToolMarkup,
} from '../sseClient';
import { createMobileToolRegistry } from '../toolRegistry';
import {
  createMonotonicClock,
  getOwnRecordValue,
  validateSafeNoteRelativePath,
} from '../toolTypes';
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
    sessionId: 'r5-session',
    runId: 'r5-run',
    toolCallId: 'r5-tc',
    settings,
    loadedExtraDomains: new Set<string>(),
  };
};

describe('Round-5 audit regressions (R5-A01..R5-A09)', () => {
  it('R5-A01: guards prototype-chain lookups across helper, skills, notes meta, undoEngine, and mood map', async () => {
    const sample: Record<string, number> = { own: 42 };
    expect(getOwnRecordValue(sample, 'own')).toBe(42);
    expect(getOwnRecordValue(sample, 'toString')).toBeUndefined();
    expect(getOwnRecordValue(sample, 'constructor')).toBeUndefined();
    expect(getOwnRecordValue(sample, 'hasOwnProperty')).toBeUndefined();
    expect(getOwnRecordValue(null, 'own')).toBeUndefined();
    expect(getOwnRecordValue(undefined, 'own')).toBeUndefined();

    const { adapter, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const undoEngine = createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO));
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, undoEngine);

    // skills.load / skills.read_reference must ignore prototype keys
    const protoSkill = await registry.getTool('skills.load')!.execute({ skillName: 'toString' }, ctx);
    expect(protoSkill.kind).toBe('ok');
    if (protoSkill.kind === 'ok') {
      expect(Array.isArray(protoSkill.data.availableSkills)).toBe(true);
    }
    const protoRef = await registry.getTool('skills.read_reference')!.execute(
      { skillName: 'record_capture', referenceKey: 'constructor' },
      ctx,
    );
    expect(protoRef.kind === 'blocked' && protoRef.code === 'not_found').toBe(true);

    // notes.meta_set, notes.rename, notes.move, notes.soft_delete, notes.restore must not treat Object.prototype.toString as meta
    await notesFs.writeNote('toString', '# Safe note');
    const metaSetRes = await registry.getTool('notes.meta_set')!.execute(
      { relativePath: 'toString', starred: true },
      ctx,
    );
    expect(metaSetRes.kind).toBe('ok');
    if (metaSetRes.kind === 'ok') {
      expect(metaSetRes.data.tags).toEqual([]);
      expect(metaSetRes.data.starred).toBe(true);
    }

    await notesFs.writeNote('valueOf', '# Rename source');
    const renameRes = await registry.getTool('notes.rename')!.execute(
      { sourcePath: 'valueOf', targetPath: 'Inbox/renamed.md' },
      ctx,
    );
    expect(renameRes.kind).toBe('ok');
    expect((await notesFs.readMeta())['Inbox/renamed.md']).toBeUndefined();

    const moveRes = await registry.getTool('notes.move')!.execute(
      { sourcePath: 'Inbox/renamed.md', targetPath: 'Archive/moved.md' },
      ctx,
    );
    expect(moveRes.kind).toBe('ok');

    await notesFs.writeNote('hasOwnProperty', '# Delete target');
    const delRes = await registry.getTool('notes.soft_delete')!.execute(
      { relativePath: 'hasOwnProperty' },
      ctx,
    );
    expect(delRes.kind).toBe('ok');
    if (delRes.kind === 'ok') {
      const restoreRes = await registry.getTool('notes.restore')!.execute(
        { trashId: delRes.data.trashId },
        ctx,
      );
      expect(restoreRes.kind).toBe('ok');
    }

    // undoEngine case 'noteMeta' must ignore inherited prototype keys on readMeta()
    const token = undoEngine.register({
      toolName: 'notes.meta_set',
      summary: 'prototype meta check',
      createdAt: FIXED_ISO,
      operations: [{ kind: 'noteMeta', path: 'toString', before: null, after: null }],
    });
    await notesFs.writeMeta('toString', null);
    const undoRes = await undoEngine.undo(token);
    expect(undoRes.ok).toBe(true);

    // MOOD_VALENCE_MAP lookup ignores prototype keys like 'toString' / 'constructor'
    for (let i = 0; i < 6; i += 1) {
      const d = `2026-12-${String(20 + i).padStart(2, '0')}`;
      await internals.collections.upsertJournal(d, {
        date: d,
        lifeLog: '测试',
        mood: i % 2 === 0 ? 'toString' : 'constructor',
        starred: false,
        showInLibrary: true,
        updatedAt: FIXED_ISO,
      });
      await internals.collections.upsertEntity('sleepRecords', {
        id: `sl-r5-${i}`,
        date: d,
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        quality: 4,
        tags: [],
        source: 'manual',
        createdAt: FIXED_ISO,
        updatedAt: FIXED_ISO,
      });
    }
    const corr = await registry.getTool('patterns.correlate')!.execute(
      { dimensions: ['mood', 'sleep'], startDate: '2026-12-20', endDate: '2026-12-25' },
      ctx,
    );
    expect(corr.kind).toBe('ok');
    if (corr.kind === 'ok') {
      const cov = corr.data.dimensionCoverage as Record<string, number>;
      expect(cov.mood).toBe(0);
    }
  });

  it('R5-A02: converts nullable JSON Schema type arrays for gemini-openai while preserving other presets', async () => {
    const raw = {
      type: 'object',
      properties: {
        calories: { type: ['number', 'null'] },
        nested: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              mixed: { type: ['string', 'number', 'null'] },
            },
          },
        },
      },
    };
    const gemini = adaptToolSchemaForProvider(raw, 'gemini-openai');
    expect(gemini.properties.calories).toEqual({ type: 'number', nullable: true });
    expect(gemini.properties.nested.items.properties.mixed).toEqual({
      type: ['string', 'number'],
      nullable: true,
    });
    expect(adaptToolSchemaForProvider(raw, 'openai')).toBe(raw);

    const registry = createMobileToolRegistry();
    const targetTools = [
      registry.getTool('diet.update')!.definition,
      registry.getTool('focusLog.replace')!.definition,
      registry.getTool('taskOccurrence.upsert')!.definition,
    ];

    const capturedBodies: Array<{ tools?: Array<{ function: { name: string; parameters: unknown } }> }> = [];
    for (const preset of ['gemini-openai', 'openai'] as const) {
      await callOpenAiCompatibleStep({
        providerPreset: preset,
        apiKey: 'sk-test-r5',
        model: preset === 'gemini-openai' ? 'gemini-2.5-flash' : 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi' }],
        tools: targetTools,
        stream: false,
        fetchImpl: async (_url, init) => {
          capturedBodies.push(JSON.parse(String(init?.body ?? '{}')));
          return new Response(
            JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
    }

    const geminiTools = capturedBodies[0].tools ?? [];
    for (const t of geminiTools) {
      const json = JSON.stringify(t.function.parameters);
      expect(json).not.toContain('"null"');
    }
    const dietParams = geminiTools.find((t) => t.function.name === 'diet__update')!.function.parameters as {
      properties: Record<string, { type: string; nullable?: boolean }>;
    };
    expect(dietParams.properties.calories).toEqual({ type: 'number', nullable: true });
    expect(dietParams.properties.cost).toEqual({ type: 'number', nullable: true });

    const focusParams = geminiTools.find((t) => t.function.name === 'focusLog__replace')!.function.parameters as {
      properties: Record<string, { type: string; nullable?: boolean }>;
    };
    expect(focusParams.properties.content).toEqual({ type: 'string', nullable: true });

    const occParams = geminiTools.find((t) => t.function.name === 'taskOccurrence__upsert')!.function.parameters as {
      properties: Record<string, { type: string; nullable?: boolean }>;
    };
    expect(occParams.properties.titleOverride).toEqual({ type: 'string', nullable: true });
    expect(occParams.properties.estimatedTimeOverride).toEqual({ type: 'number', nullable: true });

    const openaiTools = capturedBodies[1].tools ?? [];
    const openaiDietParams = openaiTools.find((t) => t.function.name === 'diet__update')!.function.parameters as {
      properties: Record<string, { type: unknown }>;
    };
    expect(openaiDietParams.properties.calories.type).toEqual(['number', 'null']);
  });

  it('R5-A03: rejects dot-prefixed note segments, registers validateArgs on all required write tools, and keeps awaiting_approval when only read-only tool succeeded', async () => {
    expect(validateSafeNoteRelativePath('.hidden/a.md').ok).toBe(false);
    expect(validateSafeNoteRelativePath('Inbox/.env').ok).toBe(false);
    expect(validateSafeNoteRelativePath('./Inbox/a.md').ok).toBe(false);
    expect(validateSafeNoteRelativePath('Inbox/../a.md').ok).toBe(false);
    expect(validateSafeNoteRelativePath('Inbox/normal.md').ok).toBe(true);

    const registry = createMobileToolRegistry();
    const requiredValidatedTools = [
      'notes.meta_set',
      'notes.create_dir',
      'notes.rename',
      'notes.move',
      'notes.soft_delete',
      'notes.restore',
      'journal.replaceDay',
      'journal.appendDailySummary',
      'weeklyReview.replace',
      'weeklyReview.append',
      'sleep.upsert',
      'sleep.batch_upsert',
      'diet.create',
      'diet.update',
      'water.setAmount',
      'focusLog.create',
      'focusLog.replace',
      'habit.create',
      'habit.update',
      'course.setException',
      'semester.upsert',
      'countdown.upsert',
      'reflectionLetter.generate_or_save',
      'taskOccurrence.upsert',
      'settings.update_public',
    ];
    for (const name of requiredValidatedTools) {
      const tool = registry.getTool(name);
      expect(tool, `missing tool ${name}`).toBeTruthy();
      expect(typeof tool?.validateArgs, `missing validateArgs on ${name}`).toBe('function');
    }
    expect(registry.getTool('notes.create_dir')!.validateArgs?.({ dirPath: '.hidden' }).ok).toBe(false);
    expect(registry.getTool('notes.meta_set')!.validateArgs?.({ relativePath: 'Inbox/.secret.md' }).ok).toBe(false);
    expect(registry.getTool('notes.rename')!.validateArgs?.({ sourcePath: '.a.md', targetPath: 'b.md' }).ok).toBe(false);
    expect(registry.getTool('notes.move')!.validateArgs?.({ sourcePath: 'a.md', targetPath: '.b.md' }).ok).toBe(false);
    expect(registry.getTool('notes.soft_delete')!.validateArgs?.({ relativePath: '.a.md' }).ok).toBe(false);
    expect(registry.getTool('notes.restore')!.validateArgs?.({ trashId: '  ' }).ok).toBe(false);
    expect(registry.getTool('settings.update_public')!.validateArgs?.({ patch: { apiKey: 'sk-x' } }).ok).toBe(false);

    // resumePending Phase 2: web.search succeeds (read-only) + course.setException fails recoverably (not_found)
    const { adapter, secretStore } = createHarness(false);
    await adapter.db.getSnapshot();
    await secretStore.saveWebSearchKey('tvly-test-key');
    await adapter.db.updateSettings({ ai: { enableWebSearch: true, outboundPolicy: 'confirm-local' } });
    const internals = adapter.getInternals();
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async () => new Response(
        JSON.stringify({ answer: 'ok', results: [{ title: 'T', url: 'https://example.com', content: 'S' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    });

    const actions: AgentPendingActionDraft[] = [
      {
        toolCallId: 'tc-ws',
        toolName: 'web.search',
        riskTier: 'tier_b',
        label: '搜索',
        summary: '搜索',
        args: { query: 'test' },
        expectedVersions: [],
        idempotencyKey: computeIdempotencyKey('run-r5-p2', 'tc-ws', 'web.search', { query: 'test' }),
      },
      {
        toolCallId: 'tc-course-miss',
        toolName: 'course.setException',
        riskTier: 'tier_b',
        label: '调课',
        summary: '调课',
        args: { courseId: 'missing-course', originalDate: MOBILE_ANCHOR_DATE, type: 'cancel' },
        expectedVersions: [],
        idempotencyKey: computeIdempotencyKey('run-r5-p2', 'tc-course-miss', 'course.setException', { courseId: 'missing-course' }),
      },
    ];
    await internals.aiMemory.savePendingRun({
      runId: 'run-r5-p2',
      sessionId: 's-r5',
      assistantMessageId: 'm-r5-p2',
      stateJson: { pendingActions: actions, activeDate: MOBILE_ANCHOR_DATE },
      expectedVersions: [],
      idempotencyKey: actions[0].idempotencyKey,
      status: 'awaiting_approval',
      expiresAt: '2027-01-02T12:00:00.000+08:00',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });

    const resumeRes = await runtime.resumePending({
      runId: 'run-r5-p2',
      approvedToolCallIds: ['tc-ws', 'tc-course-miss'],
    });
    expect(resumeRes.ok).toBe(false);
    expect(resumeRes.committedMutations).toBe(false);
    expect(resumeRes.error?.code).toBe('not_found');
    expect(resumeRes.error?.retryable).toBe(true);
    expect((await internals.aiMemory.getPendingRun('run-r5-p2'))?.status).toBe('awaiting_approval');
  });

  it('R5-A04 & R5-A05: flushes SSE event before event: switch, filters stray </tool_call>, and strips truncated EOF internal tags', () => {
    const codec = { encodeDots: true, toWireName: (n: string) => n, toCanonicalName: (n: string) => n };

    // R5-A04: valid data event immediately followed by event: error without blank line
    const deltas1: string[] = [];
    const sse1 = parseSseTextBuffer(
      'data: {"choices":[{"delta":{"content":"先到的正文"}}]}\nevent: error\ndata: {"error":{"message":"boom","code":500}}\n\n',
      codec,
      { onTextDelta: (c) => deltas1.push(c) },
    );
    expect(sse1.text).toBe('先到的正文');
    expect(deltas1.join('')).toBe('先到的正文');
    expect(sse1.streamError).toEqual({ message: 'boom', statusCode: 500 });

    // Reverse order: event: error immediately followed by event: message without blank line
    const deltas2: string[] = [];
    const sse2 = parseSseTextBuffer(
      'event: error\ndata: {"error":{"message":"first-err"}}\nevent: message\ndata: {"choices":[{"delta":{"content":"after"}}]}\n\n',
      codec,
      { onTextDelta: (c) => deltas2.push(c) },
    );
    expect(sse2.streamError).toEqual({ message: 'first-err' });
    expect(sse2.text).toBe('after');
    expect(deltas2.join('')).toBe('after');

    // R5-A05: stray </tool_call> in stream & truncated trailing </tool_call at EOF
    const deltas3: string[] = [];
    parseSseTextBuffer(
      'data: {"choices":[{"delta":{"content":"前段</tool_ca"}}]}\n\ndata: {"choices":[{"delta":{"content":"ll>后段"}}]}\n\n',
      codec,
      { onTextDelta: (c) => deltas3.push(c) },
    );
    expect(deltas3.join('')).toBe('前段后段');

    const deltas4: string[] = [];
    parseSseTextBuffer(
      'data: {"choices":[{"delta":{"content":"安全</tool_call"}}]}\n\n',
      codec,
      { onTextDelta: (c) => deltas4.push(c) },
    );
    expect(deltas4.join('')).toBe('安全');

    // stripInternalToolMarkup removes truncated EOF internal prefixes
    expect(stripInternalToolMarkup('正文</tool_call')).toBe('正文');
    expect(stripInternalToolMarkup('正文</think')).toBe('正文');
    expect(stripInternalToolMarkup('正文<ds_safety')).toBe('正文');
    expect(stripInternalToolMarkup('正文<antml:invoke name="x"')).toBe('正文');
    expect(stripInternalToolMarkup('正文<｜DSML｜tool_call')).toBe('正文');
  });

  it('R5-A06: normalizes incognito prefix in chat.search_history and passes onlyStandardPrivacy in consolidateMemories', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    await internals.collections.upsertEntity('aiChatMessages', {
      id: 'm-incog-ws',
      sessionId: '  Incognito:hidden-1',
      role: 'user',
      text: '绝密关键词R5A06',
      blocks: [],
      status: 'complete',
      createdAt: FIXED_ISO,
    });
    await internals.collections.upsertEntity('aiChatMessages', {
      id: 'm-public',
      sessionId: 'normal-session',
      role: 'user',
      text: '公开关键词R5A06',
      blocks: [],
      status: 'complete',
      createdAt: FIXED_ISO,
    });

    const hist = await registry.getTool('chat.search_history')!.execute(
      { query: '关键词R5A06' },
      {
        ...ctx,
        chatHistory: [
          { sessionId: '  INCOGNITO:mem-1', role: 'assistant', content: '内存无痕关键词R5A06', createdAt: FIXED_ISO },
        ],
      },
    );
    expect(hist.kind).toBe('ok');
    if (hist.kind === 'ok') {
      const hits = hist.data.hits as Array<{ content: string }>;
      expect(hits.map((h) => h.content)).toEqual(['公开关键词R5A06']);
    }

    // consolidateMemories must pass onlyStandardPrivacy: true
    let capturedOpts: ListMemoryItemsOptions | undefined;
    const origList = internals.aiMemory.listMemoryItems.bind(internals.aiMemory);
    const wrappedRepo = {
      ...internals.aiMemory,
      listMemoryItems: async (opts?: ListMemoryItemsOptions) => {
        capturedOpts = opts;
        return origList(opts);
      },
    };
    await consolidateMemories(wrappedRepo, FIXED_ISO);
    expect(capturedOpts?.onlyStandardPrivacy).toBe(true);
  });

  it('R5-A07: captures and verifies OCC for habit.checkIn, water.set_goal, reflectionLetter.generate_or_save, weeklyReview.*, and notes.meta_set', async () => {
    const { adapter, secretStore, notesFs } = createHarness(false);
    await adapter.db.getSnapshot();
    await secretStore.saveApiKey('sk-test-r5-occ-1234567890');
    const internals = adapter.getInternals();

    const habit: Habit = {
      id: 'h-r5',
      title: '拉伸',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    };
    await internals.collections.upsertEntity('habits', habit);
    await internals.collections.upsertEntity('habitRecords', {
      id: 'hr-r5',
      habitId: 'h-r5',
      date: MOBILE_ANCHOR_DATE,
      value: 0,
      completed: false,
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    });
    const letter: ReflectionLetter = {
      id: 'rl-r5',
      weekStart: '2026-12-28',
      weekEnd: '2027-01-03',
      generatedAt: FIXED_ISO,
      observations: [],
      suggestedAction: { title: '休息', status: 'suggested' },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    };
    await internals.collections.upsertEntity('reflectionLetters', letter);
    const review: WeeklyReview = {
      id: 'wr-r5',
      startDate: MOBILE_ANCHOR_DATE,
      endDate: MOBILE_ANCHOR_DATE,
      content: '旧复盘',
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    };
    await internals.collections.upsertEntity('weeklyReviews', review);
    await notesFs.writeNote('Inbox/meta-occ.md', '# Body v1');
    await notesFs.writeMeta('Inbox/meta-occ.md', { tags: ['初始'], starred: false });
    await adapter.db.updateSettings({ ai: { autoLowRiskWrites: false } });

    let step = 0;
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
      fetchImpl: async () => {
        step += 1;
        const toolCalls =
          step === 1
            ? [
                {
                  id: 'tc-h',
                  type: 'function',
                  function: { name: 'habit__checkIn', arguments: JSON.stringify({ habitId: 'h-r5', date: MOBILE_ANCHOR_DATE }) },
                },
                {
                  id: 'tc-wg',
                  type: 'function',
                  function: { name: 'water__set_goal', arguments: JSON.stringify({ goal: 2200 }) },
                },
                {
                  id: 'tc-rl',
                  type: 'function',
                  function: { name: 'reflectionLetter__generate_or_save', arguments: JSON.stringify({ weekStart: '2026-12-28', weekEnd: '2027-01-03', encouragement: '新版' }) },
                },
                {
                  id: 'tc-wr',
                  type: 'function',
                  function: { name: 'weeklyReview__append', arguments: JSON.stringify({ content: '追加一句' }) },
                },
                {
                  id: 'tc-nm',
                  type: 'function',
                  function: { name: 'notes__meta_set', arguments: JSON.stringify({ relativePath: 'Inbox/meta-occ.md', starred: true }) },
                },
              ]
            : [];
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'tool_calls', message: { content: '', tool_calls: toolCalls } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const turn = await runtime.runTurn({
      sessionId: 'occ-r5',
      input: '检查 R5 OCC',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
    });
    expect(turn.status).toBe('awaiting_approval');
    const byTool = new Map((turn.pendingActions ?? []).map((a) => [a.toolName, a]));
    expect(byTool.get('habit.checkIn')?.expectedVersions).toEqual([
      expect.objectContaining({ collection: 'habits', entityId: 'h-r5' }),
      expect.objectContaining({ collection: 'habitRecords', entityId: `h-r5:${MOBILE_ANCHOR_DATE}`, date: MOBILE_ANCHOR_DATE }),
    ]);
    expect(byTool.get('water.set_goal')?.expectedVersions).toEqual([
      expect.objectContaining({ collection: 'settings', entityId: 'settings' }),
    ]);
    expect(byTool.get('reflectionLetter.generate_or_save')?.expectedVersions).toEqual([
      expect.objectContaining({ collection: 'reflectionLetters', entityId: '2026-12-28', date: '2026-12-28' }),
    ]);
    expect(byTool.get('weeklyReview.append')?.expectedVersions).toEqual([
      expect.objectContaining({ collection: 'weeklyReviews', entityId: MOBILE_ANCHOR_DATE, date: MOBILE_ANCHOR_DATE }),
    ]);
    expect(byTool.get('notes.meta_set')?.expectedVersions).toEqual([
      expect.objectContaining({ collection: 'notesMeta', entityId: 'Inbox/meta-occ.md', notePath: 'Inbox/meta-occ.md' }),
    ]);

    // Modifying ONLY markdown body must NOT block notes.meta_set
    await notesFs.writeNote('Inbox/meta-occ.md', '# Body v2 changed without touching meta');
    const metaOk = await runtime.resumePending({
      runId: turn.runId,
      approvedToolCallIds: ['tc-nm'],
    });
    expect(metaOk.ok).toBe(true);

    // Modifying note meta MUST trigger occ_conflict on a fresh pending run
    step = 0;
    const turn2 = await runtime.runTurn({
      sessionId: 'occ-r5-2',
      input: '再次检查元信息 OCC',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
    });
    await notesFs.writeMeta('Inbox/meta-occ.md', { tags: ['被改过'], starred: false });
    const metaConflict = await runtime.resumePending({
      runId: turn2.runId,
      approvedToolCallIds: ['tc-nm'],
    });
    expect(metaConflict.ok).toBe(false);
    expect(metaConflict.error?.code).toBe('occ_conflict');

    // Concurrent update to habitRecords triggers occ_conflict
    await internals.collections.upsertEntity('habitRecords', {
      id: 'hr-r5',
      habitId: 'h-r5',
      date: MOBILE_ANCHOR_DATE,
      value: 1,
      completed: true,
      createdAt: FIXED_ISO,
      updatedAt: '2027-01-01T13:00:00.000+08:00',
    });
    const habitConflict = await runtime.resumePending({
      runId: turn2.runId,
      approvedToolCallIds: ['tc-h'],
    });
    expect(habitConflict.ok).toBe(false);
    expect(habitConflict.error?.code).toBe('occ_conflict');

    // Concurrent update to reflectionLetters triggers occ_conflict
    await internals.collections.upsertEntity('reflectionLetters', {
      ...letter,
      encouragement: '中途更新',
      updatedAt: '2027-01-01T13:05:00.000+08:00',
    });
    const letterConflict = await runtime.resumePending({
      runId: turn2.runId,
      approvedToolCallIds: ['tc-rl'],
    });
    expect(letterConflict.ok).toBe(false);
    expect(letterConflict.error?.code).toBe('occ_conflict');

    // Concurrent update to settings triggers occ_conflict for water.set_goal
    await adapter.db.updateSettings({ diet: { dailyWaterGoal: 2500 } });
    const waterGoalConflict = await runtime.resumePending({
      runId: turn2.runId,
      approvedToolCallIds: ['tc-wg'],
    });
    expect(waterGoalConflict.ok).toBe(false);
    expect(waterGoalConflict.error?.code).toBe('occ_conflict');
  });

  it('R5-A08: validates taskOccurrence.upsert parent/fields and sleep.batch_upsert records strictly', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    const internals = adapter.getInternals();
    const registry = createMobileToolRegistry();
    const ctx = await makeToolCtx(adapter, createUndoEngine(internals, createMonotonicClock(() => FIXED_ISO)));

    const occTool = registry.getTool('taskOccurrence.upsert')!;
    // Missing parent task
    const missingRes = await occTool.execute({ taskId: 'no-such-task', occurrenceDate: MOBILE_ANCHOR_DATE }, ctx);
    expect(missingRes.kind === 'blocked' && missingRes.code === 'not_found').toBe(true);

    // Non-recurring parent task
    const singleTask: Task = {
      id: 't-single-r5',
      title: '单次任务',
      status: 'todo',
      isDailyPlan: true,
      timeSpent: 0,
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      deletedAt: null,
    };
    await internals.collections.upsertEntity('tasks', singleTask);
    const nonRecRes = await occTool.execute({ taskId: 't-single-r5', occurrenceDate: MOBILE_ANCHOR_DATE }, ctx);
    expect(nonRecRes.kind === 'blocked' && nonRecRes.code === 'invalid_args').toBe(true);

    // Deleted recurring parent task
    await internals.collections.upsertEntity('tasks', {
      id: 't-del-rec-r5',
      title: '已删重复任务',
      status: 'todo',
      isDailyPlan: true,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: MOBILE_ANCHOR_DATE,
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
      deletedAt: FIXED_ISO,
    });
    const delRecRes = await occTool.execute({ taskId: 't-del-rec-r5', occurrenceDate: MOBILE_ANCHOR_DATE }, ctx);
    expect(delRecRes.kind === 'blocked' && delRecRes.code === 'not_found').toBe(true);

    // Live recurring parent task + field validations
    await internals.collections.upsertEntity('tasks', {
      id: 't-rec-r5',
      title: '每日阅读',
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
    expect(occTool.validateArgs?.({ taskId: 't-rec-r5', occurrenceDate: MOBILE_ANCHOR_DATE, statusOverride: 'invalid' }).ok).toBe(false);
    expect(occTool.validateArgs?.({ taskId: 't-rec-r5', occurrenceDate: MOBILE_ANCHOR_DATE, titleOverride: '   ' }).ok).toBe(false);
    expect(occTool.validateArgs?.({ taskId: 't-rec-r5', occurrenceDate: MOBILE_ANCHOR_DATE, descriptionOverride: 123 }).ok).toBe(false);
    expect(occTool.validateArgs?.({ taskId: 't-rec-r5', occurrenceDate: MOBILE_ANCHOR_DATE, startTimeOverride: '25:00' }).ok).toBe(false);
    expect(occTool.validateArgs?.({ taskId: 't-rec-r5', occurrenceDate: MOBILE_ANCHOR_DATE, endTimeOverride: '9:30' }).ok).toBe(false);
    expect(occTool.validateArgs?.({ taskId: 't-rec-r5', occurrenceDate: MOBILE_ANCHOR_DATE, estimatedTimeOverride: -5 }).ok).toBe(false);

    const validOcc = await occTool.execute(
      {
        taskId: 't-rec-r5',
        occurrenceDate: MOBILE_ANCHOR_DATE,
        statusOverride: 'skipped',
        titleOverride: '  今日精读  ',
        descriptionOverride: null,
        startTimeOverride: '08:30',
        endTimeOverride: null,
        estimatedTimeOverride: 0,
      },
      ctx,
    );
    expect(validOcc.kind).toBe('ok');
    if (validOcc.kind === 'ok') {
      const occ = validOcc.data.occurrence as Record<string, unknown>;
      expect(occ.statusOverride).toBe('skipped');
      expect(occ.titleOverride).toBe('今日精读');
      expect(occ.descriptionOverride).toBeNull();
      expect(occ.startTimeOverride).toBe('08:30');
      expect(occ.endTimeOverride).toBeNull();
      expect(occ.estimatedTimeOverride).toBe(0);
    }

    // sleep.batch_upsert rejects empty, non-object items, and invalid dates in both validateArgs and execute
    const sleepBatchTool = registry.getTool('sleep.batch_upsert')!;
    for (const badArgs of [
      { records: [] },
      { records: [null] },
      { records: ['bad'] },
      { records: [{ date: '2027-02-30', bedTime: '23:00', wakeTime: '07:00' }] },
    ]) {
      expect(sleepBatchTool.validateArgs?.(badArgs).ok).toBe(false);
      const execRes = await sleepBatchTool.execute(badArgs, ctx);
      expect(execRes.kind === 'blocked' && execRes.code === 'invalid_args').toBe(true);
    }
  });

  it('R5-A09: routes demo sandbox water.setAmount through approval card when autoLowRiskWrites is false', async () => {
    const { adapter } = createHarness(false);
    await adapter.db.getSnapshot();
    await adapter.db.updateSettings({ ai: { autoLowRiskWrites: false, allowWellnessWrites: true } });
    const internals = adapter.getInternals();
    const runtime = createMobileAgentRuntime({
      internals,
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => FIXED_ISO,
    });

    const turn = await runtime.runTurn({
      sessionId: 'demo-water-approval',
      input: '我刚才喝水 350ml',
      demoMode: true,
    });
    expect(turn.status).toBe('awaiting_approval');
    expect(turn.pendingActions).toHaveLength(1);
    expect(turn.pendingActions?.[0]?.toolName).toBe('water.setAmount');
    expect(turn.pendingActions?.[0]?.riskTier).toBe('tier_b');
    expect((await internals.collections.listCollection('waterRecords', { includeDeleted: false }))).toHaveLength(0);
    expect(await internals.aiMemory.getPendingRun(turn.runId)).not.toBeNull();

    const resumed = await runtime.resumePending({
      runId: turn.runId,
      approvedToolCallIds: [turn.pendingActions![0].toolCallId],
    });
    expect(resumed.ok).toBe(true);
    const waters = await internals.collections.listCollection('waterRecords', { includeDeleted: false });
    expect(waters).toHaveLength(1);
    expect(waters[0].amount).toBe(350);
  });
});
