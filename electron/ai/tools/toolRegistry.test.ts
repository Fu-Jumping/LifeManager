// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import { createFocusSessionRuntime } from '../../focusSessionRuntime';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { ensureSchema } from '../../storage/schema';
import { freezeToolDefinitions } from '../toolSchemaFreeze';
import { createFocusControlTools } from './focusControlTools';
import { createMemoryTools } from './memoryTools';
import { createNotesTools } from './notesTools';
import { createReadTools } from './readTools';
import { createSignatureTools } from './signatureTools';
import { createSkillTools } from './skillTools';
import type { AgentRegisteredTool, AgentToolContext } from './toolContract';
import { createAgentToolRegistry, findSensitiveCredentialInArgs } from './toolRegistry';
import { findSensitiveSettingsField } from './riskPolicy';
import { createWriteTools } from './writeTools';

const makeContext = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-1',
  sessionId: 'session-1',
  nowIso: '2026-12-10T09:00:00.000Z',
  userInput: '帮我安排今天的学习计划',
  ...overrides,
});

const makeTool = (
  name: string,
  overrides: Partial<AgentRegisteredTool> = {},
): AgentRegisteredTool => ({
  definition: {
    name,
    description: `Tool ${name}`,
    parameters: {
      type: 'object',
      properties: {
        b: { type: 'string' },
        a: { type: 'number' },
      },
    },
  },
  riskTier: 'read',
  readOnly: true,
  execute: async (args) => ({
    kind: 'ok',
    data: args,
    summary: `Executed ${name}`,
  }),
  ...overrides,
});

describe('toolRegistry', () => {
  it('stores tools sorted ascending by name with canonical frozen parameters for prefix cache stability', () => {
    const registryA = createAgentToolRegistry([
      makeTool('z.tool'),
      makeTool('a.tool'),
      makeTool('m.tool'),
    ]);
    const registryB = createAgentToolRegistry([
      makeTool('m.tool'),
      makeTool('z.tool'),
      makeTool('a.tool'),
    ]);

    const defsA = registryA.listDefinitions();
    const defsB = registryB.listDefinitions();

    expect(defsA.map((d) => d.name)).toEqual(['a.tool', 'm.tool', 'z.tool']);
    expect(freezeToolDefinitions(defsA).schemaHash).toBe(
      freezeToolDefinitions(defsB).schemaHash,
    );
    expect(Object.isFrozen(defsA[0])).toBe(true);
    expect(Object.isFrozen(defsA[0]?.parameters)).toBe(true);
  });

  it('rejects duplicate or invalid tool names loudly on construction', () => {
    expect(() =>
      createAgentToolRegistry([makeTool('dup.tool'), makeTool('dup.tool')]),
    ).toThrow(/重复工具名/);

    expect(() => createAgentToolRegistry([makeTool('   ')])).toThrow(/非空字符串/);
    expect(() => createAgentToolRegistry([makeTool(' bad.name ')])).toThrow(/首尾空白/);
  });

  it('excludes tier_c from listDefinitions even when requested in allowedTools and filters by allowedTools', () => {
    const registry = createAgentToolRegistry([
      makeTool('records.query', { riskTier: 'read', readOnly: true }),
      makeTool('notes.create_note', { riskTier: 'tier_b', readOnly: false }),
      makeTool('system.wipe', { riskTier: 'tier_c', readOnly: false }),
    ]);

    expect(registry.listDefinitions().map((d) => d.name)).toEqual([
      'notes.create_note',
      'records.query',
    ]);

    expect(
      registry
        .listDefinitions(new Set(['records.query', 'system.wipe']))
        .map((d) => d.name),
    ).toEqual(['records.query']);

    expect(registry.listDefinitions(new Set())).toEqual([]);
    expect(registry.getTool('system.wipe')?.riskTier).toBe('tier_c');
  });

  it('blocks missing tools, disallowed tools, tier_c tools, and aborted signals before execution', async () => {
    const executeSpy = vi.fn(async () => ({
      kind: 'ok' as const,
      data: {},
      summary: 'ok',
    }));

    const registry = createAgentToolRegistry([
      makeTool('records.query', { execute: executeSpy }),
      makeTool('danger.wipe', { riskTier: 'tier_c', readOnly: false, execute: executeSpy }),
    ]);

    const abortedController = new AbortController();
    abortedController.abort();
    const abortedOutcome = await registry.executeToolCall(
      { id: 'c1', name: 'records.query', args: {} },
      makeContext({ signal: abortedController.signal }),
    );
    expect(abortedOutcome).toMatchObject({
      kind: 'blocked',
      code: 'error',
      recoverable: false,
    });

    const missingOutcome = await registry.executeToolCall(
      { id: 'c2', name: 'unknown.tool', args: {} },
      makeContext(),
    );
    expect(missingOutcome).toMatchObject({
      kind: 'blocked',
      code: 'not_found',
      recoverable: true,
    });

    const notAllowedOutcome = await registry.executeToolCall(
      { id: 'c3', name: 'records.query', args: {} },
      makeContext({ allowedTools: new Set(['notes.read']) }),
    );
    expect(notAllowedOutcome).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });

    const tierCOutcome = await registry.executeToolCall(
      { id: 'c4', name: 'danger.wipe', args: {} },
      makeContext({ allowedTools: new Set(['danger.wipe']) }),
    );
    expect(tierCOutcome).toEqual({
      kind: 'blocked',
      code: 'tier_c_forbidden',
      message: expect.stringContaining('高风险操作'),
      recoverable: false,
    });
    expect(tierCOutcome.kind === 'blocked' ? tierCOutcome.message : '').not.toContain('Tier C');

    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('validates arguments, passes normalized args and currentToolCallId, and catches thrown tool errors', async () => {
    const registry = createAgentToolRegistry([
      makeTool('validated.tool', {
        definition: {
          name: 'validated.tool',
          description: 'Tool validated.tool',
          parameters: {
            type: 'object',
            properties: {
              count: { type: 'number' },
            },
          },
        },
        validateArgs: (args) => {
          if (typeof args.count !== 'number') {
            return { ok: false, error: 'count 必须是数字' };
          }
          return { ok: true, normalized: { count: Math.trunc(args.count) } };
        },
        execute: async (args, ctx) => ({
          kind: 'ok',
          data: { args, callId: ctx.currentToolCallId },
          summary: 'ok',
        }),
      }),
      makeTool('throwing.tool', {
        execute: async () => {
          throw new Error('底层读取故障');
        },
      }),
    ]);

    const badShape = await registry.executeToolCall(
      { id: 'c1', name: 'validated.tool', args: ['not-an-object'] as unknown as Record<string, unknown> },
      makeContext(),
    );
    expect(badShape).toMatchObject({
      kind: 'blocked',
      code: 'invalid_args',
      recoverable: true,
    });

    const badValidation = await registry.executeToolCall(
      { id: 'c2', name: 'validated.tool', args: { count: 'abc' } },
      makeContext(),
    );
    expect(badValidation).toEqual({
      kind: 'blocked',
      code: 'invalid_args',
      message: 'count 必须是数字',
      recoverable: true,
    });

    const validOutcome = await registry.executeToolCall(
      { id: 'call-99', name: 'validated.tool', args: { count: 4.8 } },
      makeContext(),
    );
    expect(validOutcome).toEqual({
      kind: 'ok',
      data: { args: { count: 4 }, callId: 'call-99' },
      summary: 'ok',
    });

    const errorOutcome = await registry.executeToolCall(
      { id: 'c3', name: 'throwing.tool', args: {} },
      makeContext(),
    );
    expect(errorOutcome).toEqual({
      kind: 'blocked',
      code: 'error',
      message: '底层读取故障',
      recoverable: true,
    });
  });

  it('blocks outcome if signal aborts during asynchronous tool execution', async () => {
    const controller = new AbortController();
    const registry = createAgentToolRegistry([
      makeTool('slow.tool', {
        execute: async () => {
          controller.abort();
          return { kind: 'ok', data: { ok: true }, summary: 'done' };
        },
      }),
    ]);

    const outcome = await registry.executeToolCall(
      { id: 'c-abort', name: 'slow.tool', args: {} },
      makeContext({ signal: controller.signal }),
    );
    expect(outcome).toMatchObject({
      kind: 'blocked',
      code: 'error',
      recoverable: false,
    });
  });

  it('assembles full pure-Node tool registry (read/notes/write/memory/focusControl/signature/skill), executes end-to-end, and hides tier_c', async () => {
    const notesRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-reg-notes-'));
    const sqlite = new Database(':memory:');
    ensureSchema(sqlite);
    const ftsRepo = createFtsIndexRepository(sqlite);
    const memoryRepo = createAgentMemoryRepository(sqlite);
    let dbState: DBData = {
      tasks: [],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      dietFavorites: [],
      waterRecords: [],
      reflectionLetters: [],
    };
    const focusRuntime = createFocusSessionRuntime({
      addFocusSession: async () => undefined,
      setInterval: vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>),
      clearInterval: vi.fn(),
    });

    try {
      const allTools = [
        ...createReadTools({
          getSnapshot: () => dbState,
          ftsRepo,
          memoryRepo,
          getLiveFocusSnapshot: () => focusRuntime.getSnapshot(),
        }),
        ...createNotesTools({
          getNotesRoot: () => notesRoot,
          ftsRepo,
        }),
        ...createWriteTools({
          getSnapshot: () => dbState,
          mutateDB: async (mutator) => {
            const draft = structuredClone(dbState);
            const { changedKeys, result } = mutator(draft);
            if (changedKeys.length > 0) dbState = draft;
            return result;
          },
        }),
        ...createMemoryTools({
          memoryRepo,
          getSnapshot: () => dbState,
        }),
        ...createFocusControlTools({
          focusRuntime,
          focusFloatingManager: null,
        }),
        ...createSignatureTools({
          getSnapshot: () => dbState,
        }),
        ...createSkillTools({
          catalog: {
            skillsRoot: notesRoot,
            byName: new Map(),
            summaries: [],
          },
          getRunSkillState: () => ({
            activeSkills: new Set(),
            activatedAtTurn: {},
            loadedBodies: new Map(),
          }),
        }),
      ];

      const bus = createAgentToolRegistry(allTools);
      const defs = bus.listDefinitions();
      const defNames = defs.map((d) => d.name);

      // Tier C tools are hidden from definitions and blocked on execution
      for (const tierCName of [
        'records.hard_delete',
        'system.clear_all',
        'settings.api_key',
        'settings.privacy',
      ]) {
        expect(defNames).not.toContain(tierCName);
        const blockedRes = await bus.executeToolCall(
          { id: `tc-${tierCName}`, name: tierCName, args: {} },
          makeContext({ bypassHitlWithSnapshot: true }),
        );
        expect(blockedRes).toMatchObject({ kind: 'blocked', code: 'tier_c_forbidden' });
      }

      // End-to-end execution across read, notes, write, memory, and focusControl in pure Node
      const taskRes = await bus.executeToolCall(
        { id: 'e2e-task', name: 'task.create', args: { title: '全量注册表验收任务' } },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(taskRes.kind).toBe('ok');

      const settingsRes = await bus.executeToolCall(
        { id: 'e2e-settings', name: 'settings.get_public', args: {} },
        makeContext(),
      );
      expect(settingsRes.kind).toBe('ok');

      const noteCreateRes = await bus.executeToolCall(
        { id: 'e2e-note', name: 'notes.create_note', args: { relativePath: 'e2e.md', content: '# E2E' } },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(noteCreateRes.kind).toBe('ok');

      const memFactRes = await bus.executeToolCall(
        {
          id: 'e2e-mem',
          name: 'memory.save_fact',
          args: { domain: 'study', title: '测试事实', content: '每天晚上九点复盘' },
        },
        makeContext(),
      );
      expect(memFactRes.kind).toBe('ok');

      const floatingRes = await bus.executeToolCall(
        { id: 'e2e-float', name: 'focus.floating_control', args: { action: 'show' } },
        makeContext(),
      );
      expect(floatingRes).toMatchObject({ kind: 'ok', data: { available: false, headless: true } });

      // Wave 1: read-only tools mislabeled as tier_a must have riskTier === 'read'
      expect(bus.getTool('memory.list_commitments')?.riskTier).toBe('read');
      expect(bus.getTool('notes.meta_get')?.riskTier).toBe('read');

      // Wave 1: unknown top-level arguments are rejected with recoverable invalid_args & supported field hints
      const badQuery = await bus.executeToolCall(
        { id: 'e2e-bad-query', name: 'records.query', args: { collection: 'tasks', date: '2026-12-21' } },
        makeContext(),
      );
      expect(badQuery).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: true });
      if (badQuery.kind === 'blocked') {
        expect(badQuery.message).toContain('date');
        expect(badQuery.message).toContain('dateRange');
      }

      const badTaskCreate = await bus.executeToolCall(
        {
          id: 'e2e-bad-task',
          name: 'task.create',
          args: { title: '背单词', dueDate: '2026-12-22', priority: 'high' },
        },
        makeContext(),
      );
      expect(badTaskCreate).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: true });
      if (badTaskCreate.kind === 'blocked') {
        expect(badTaskCreate.message).toContain('dueDate');
        expect(badTaskCreate.message).toContain('priority');
        expect(badTaskCreate.message).toContain('planDate');
      }

      // Specialized ISS-060 hint for taskType: 'progress' is preserved before generic unknown-key message
      const taskTypeHint = await bus.executeToolCall(
        { id: 'e2e-task-type', name: 'task.create', args: { title: '背单词', taskType: 'progress' } },
        makeContext(),
      );
      expect(taskTypeHint).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: true });
      if (taskTypeHint.kind === 'blocked') {
        expect(taskTypeHint.message).toContain('dateMode: "progress"');
      }

      const badNoteCreate = await bus.executeToolCall(
        {
          id: 'e2e-bad-note',
          name: 'notes.create_note',
          args: { relativePath: 'bad.md', content: '# Bad', tags: ['math'] },
        },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(badNoteCreate).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: true });
      if (badNoteCreate.kind === 'blocked') {
        expect(badNoteCreate.message).toContain('tags');
      }

      // Tier C flags must remain tier_c_forbidden (non-recoverable) rather than invalid_args
      const tierCFlag = await bus.executeToolCall(
        { id: 'e2e-tierc-flag', name: 'task.softDelete', args: { taskId: 't1', hardDelete: true } },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(tierCFlag).toMatchObject({ kind: 'blocked', code: 'tier_c_forbidden', recoverable: false });

      // Legitimate aliases (e.g. tasks.batch_reschedule({ tasks: [...] })) and memory tools reject unknown keys cleanly
      const badMemoryFact = await bus.executeToolCall(
        {
          id: 'e2e-bad-mem',
          name: 'memory.save_fact',
          args: { domain: 'study', title: '测试', content: '每天九点复盘', bogusField: 123 },
        },
        makeContext(),
      );
      expect(badMemoryFact).toMatchObject({ kind: 'blocked', code: 'invalid_args', recoverable: true });
      if (badMemoryFact.kind === 'blocked') {
        expect(badMemoryFact.message).toContain('bogusField');
      }

      const taskIdForAlias = dbState.tasks[0]?.id;
      expect(taskIdForAlias).toBeTruthy();
      const aliasRes = await bus.executeToolCall(
        {
          id: 'e2e-alias',
          name: 'tasks.batch_reschedule',
          args: { tasks: [{ taskId: taskIdForAlias, planDate: '2026-12-22' }] },
        },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(aliasRes.kind).toBe('ok');

      // RC-4: 此前缺少单工具校验的写工具（如 diet.create / sleep.upsert / focusLog.create）同样由注册表统一拦截敏感凭证
      const dietSecretRes = await bus.executeToolCall(
        {
          id: 'e2e-cred-diet',
          name: 'diet.create',
          args: { name: '午饭 sk-proj-TestLeak1234567890abcdef', date: '2026-12-22', time: '12:00', mealType: 'lunch' },
        },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(dietSecretRes).toMatchObject({
        kind: 'blocked',
        code: 'permission_denied',
        recoverable: false,
      });

      const sleepSecretRes = await bus.executeToolCall(
        {
          id: 'e2e-cred-sleep',
          name: 'sleep.upsert',
          args: { date: '2026-12-22', bedTime: '23:00', wakeTime: '07:00', memo: '银行卡密码是：123456' },
        },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(sleepSecretRes).toMatchObject({
        kind: 'blocked',
        code: 'permission_denied',
        recoverable: false,
      });

      const focusSecretRes = await bus.executeToolCall(
        {
          id: 'e2e-cred-focus',
          name: 'focusLog.create',
          args: { date: '2026-12-22', startTime: '09:00', endTime: '09:25', tag: 'tvly-dev-abcdef1234567890' },
        },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(focusSecretRes).toMatchObject({
        kind: 'blocked',
        code: 'permission_denied',
        recoverable: false,
      });
    } finally {
      focusRuntime.dispose();
      sqlite.close();
      await fs.rm(notesRoot, { recursive: true, force: true });
    }
  });

  it('blocks sensitive credentials recursively across all non-readOnly tools while allowing readOnly tools and exempt keys like oldText', async () => {
    const writeSpy = vi.fn(async (args: Record<string, unknown>) => ({
      kind: 'ok' as const,
      data: args,
      summary: 'written',
    }));
    const readSpy = vi.fn(async (args: Record<string, unknown>) => ({
      kind: 'ok' as const,
      data: args,
      summary: 'read',
    }));

    const registry = createAgentToolRegistry([
      makeTool('custom.write', {
        definition: {
          name: 'custom.write',
          description: 'Custom write tool',
          parameters: {
            type: 'object',
            additionalProperties: true,
          },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: writeSpy,
      }),
      makeTool('custom.read', {
        definition: {
          name: 'custom.read',
          description: 'Custom read tool',
          parameters: {
            type: 'object',
            additionalProperties: true,
          },
        },
        riskTier: 'read',
        readOnly: true,
        execute: readSpy,
      }),
    ]);

    const blockedPayloads: Array<{ label: string; args: Record<string, unknown> }> = [
      { label: 'sk key', args: { content: 'sk-1234567890abcdef123456' } },
      { label: 'tvly key', args: { memo: '搜索密钥 tvly-dev-abcdef1234567890' } },
      { label: 'double delimiter cn password', args: { title: '银行卡密码是：123456' } },
      {
        label: 'nested array item',
        args: { items: [{ title: '普通项' }, { note: 'sk_live_1234567890abcdef1234' }] },
      },
      {
        label: 'nested object field',
        args: { payload: { meta: { remark: '微信密码大概是 88481234' } } },
      },
      {
        label: 'newText with credential even when oldText is exempt',
        args: { oldText: '银行卡密码是：123456', newText: '新密码为：654321' },
      },
    ];

    for (const payload of blockedPayloads) {
      const outcome = await registry.executeToolCall(
        { id: `blk-${payload.label}`, name: 'custom.write', args: payload.args },
        makeContext(),
      );
      expect(outcome, `应拦截非只读工具敏感参数: ${payload.label}`).toEqual({
        kind: 'blocked',
        code: 'permission_denied',
        message: '出于隐私安全考虑，系统已拦截疑似密码、密钥或银行卡号等敏感凭证，不会保存到本地记录。',
        recoverable: false,
      });
    }
    expect(writeSpy).not.toHaveBeenCalled();

    // 只读工具不拦截敏感凭证查询（便于检索定位待清理内容）
    const readOutcome = await registry.executeToolCall(
      { id: 'read-secret', name: 'custom.read', args: { query: '银行卡密码是：123456 sk-1234567890abcdef' } },
      makeContext(),
    );
    expect(readOutcome.kind).toBe('ok');
    expect(readSpy).toHaveBeenCalledTimes(1);

    // 豁免键（如 oldText 用于从笔记删除旧密码，以及内部 ID / expectedContentHash）不被误拦
    const cleanOldSecretOutcome = await registry.executeToolCall(
      {
        id: 'write-exempt',
        name: 'custom.write',
        args: {
          oldText: '银行卡密码是：123456，API Key: sk-1234567890abcdef1234',
          newText: '（已清理历史敏感记录）',
          expectedContentHash: '6222021001123456789',
          taskId: '6222021001123456789',
          memoryId: 'sk-1234567890abcdef1234',
          fieldKey: 'password_reset',
        },
      },
      makeContext(),
    );
    expect(cleanOldSecretOutcome.kind).toBe('ok');
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(
      findSensitiveCredentialInArgs({
        expectedVersions: [{ collection: 'notes', entityId: '6222021001123456789' }],
      }).matched,
    ).toBe(false);
  });

  it('BUG-06c: notes.rename and notes.move accept both canonical sourcePath/targetPath and oldPath/newPath aliases through toolRegistry', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-registry-notes-alias-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'archive'), { recursive: true });
      await fs.writeFile(path.join(tmpDir, 'a.md'), '# A\ncontent', 'utf8');
      await fs.writeFile(path.join(tmpDir, 'b.md'), '# B\ncontent', 'utf8');

      const registry = createAgentToolRegistry(
        createNotesTools({
          getNotesRoot: () => tmpDir,
        }),
      );
      const bypassCtx = makeContext({ bypassHitlWithSnapshot: true });

      const renameCanonical = await registry.executeToolCall(
        {
          id: 'rename-canonical',
          name: 'notes.rename',
          args: { sourcePath: 'a.md', targetPath: 'a-renamed.md' },
        },
        bypassCtx,
      );
      expect(renameCanonical.kind).toBe('ok');

      const renameAlias = await registry.executeToolCall(
        {
          id: 'rename-alias',
          name: 'notes.rename',
          args: { oldPath: 'a-renamed.md', newPath: 'a-alias.md' },
        },
        bypassCtx,
      );
      expect(renameAlias.kind).toBe('ok');

      const moveCanonical = await registry.executeToolCall(
        {
          id: 'move-canonical',
          name: 'notes.move',
          args: { sourcePath: 'a-alias.md', targetPath: 'archive/a-alias.md' },
        },
        bypassCtx,
      );
      expect(moveCanonical.kind).toBe('ok');

      const moveAlias = await registry.executeToolCall(
        {
          id: 'move-alias',
          name: 'notes.move',
          args: { oldPath: 'b.md', newPath: 'archive/b-moved.md' },
        },
        bypassCtx,
      );
      expect(moveAlias.kind).toBe('ok');

      // Unknown extra keys are still rejected
      const badUnknown = await registry.executeToolCall(
        {
          id: 'move-unknown',
          name: 'notes.move',
          args: { oldPath: 'archive/b-moved.md', newPath: 'b.md', unexpectedKey: true },
        },
        bypassCtx,
      );
      expect(badUnknown).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('BUG-03c: toolRegistry blocks nested Tier C flags inside arbitrary payload structures', async () => {
    const executeSpy = vi.fn(async () => ({
      kind: 'ok' as const,
      data: {},
      summary: 'ok',
    }));
    const registry = createAgentToolRegistry([
      makeTool('settings.update_public', {
        riskTier: 'tier_a',
        readOnly: false,
        definition: {
          name: 'settings.update_public',
          description: 'update public settings',
          parameters: {
            type: 'object',
            properties: { patch: { type: 'object' } },
          },
        },
        execute: executeSpy,
      }),
    ]);

    const blocked = await registry.executeToolCall(
      {
        id: 'nested-tier-c',
        name: 'settings.update_public',
        args: { patch: { focus: { clearAll: true } } },
      },
      makeContext(),
    );
    expect(blocked).toMatchObject({
      kind: 'blocked',
      code: 'tier_c_forbidden',
      recoverable: false,
    });
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('Stage 2: listDefinitions honors excludeInternal=true for internal meta-tools while default includes them', () => {
    const registry = createAgentToolRegistry([
      makeTool('records.query', { riskTier: 'read', readOnly: true }),
      makeTool('skills.load', { riskTier: 'read', readOnly: true, internalOnly: true }),
      makeTool('skills.read_reference', { riskTier: 'read', readOnly: true, internalOnly: true }),
      makeTool('tools.load_extra', { riskTier: 'read', readOnly: true, internalOnly: true }),
      makeTool('system.wipe', { riskTier: 'tier_c', readOnly: false }),
    ]);

    expect(registry.listDefinitions().map((d) => d.name)).toEqual([
      'records.query',
      'skills.load',
      'skills.read_reference',
      'tools.load_extra',
    ]);
    expect(registry.listDefinitions(undefined, { excludeInternal: true }).map((d) => d.name)).toEqual([
      'records.query',
    ]);
    expect(
      registry
        .listDefinitions(new Set(['records.query', 'skills.load', 'tools.load_extra']), {
          excludeInternal: true,
        })
        .map((d) => d.name),
    ).toEqual(['records.query']);
  });

  it('AI-151 & AI-085: rejects unexpected expectedVersions as an unknown field, merges unknown-key hints, and blocks credentials directly in toolMiddleware', async () => {
    const registry = createAgentToolRegistry([
      makeTool('custom.echo', {
        riskTier: 'tier_a',
        readOnly: false,
        definition: {
          name: 'custom.echo',
          description: 'echo',
          parameters: {
            type: 'object',
            properties: { title: { type: 'string' } },
          },
        },
        validateArgs: (args) =>
          typeof args.title === 'string' && args.title.trim().length > 0
            ? { ok: true, normalized: { title: args.title.trim() } }
            : { ok: false, error: 'title 不能为空' },
      }),
    ]);

    const badVersions = await registry.executeToolCall(
      { id: 'v1', name: 'custom.echo', args: { title: 'ok', expectedVersions: [{ bad: 1 }] } },
      makeContext(),
    );
    expect(badVersions).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
    if (badVersions.kind === 'blocked') {
      expect(badVersions.message).toContain('expectedVersions');
    }

    const mergedHint = await registry.executeToolCall(
      { id: 'm1', name: 'custom.echo', args: { title: '', mystery: 123 } },
      makeContext(),
    );
    expect(mergedHint.kind).toBe('blocked');
    if (mergedHint.kind === 'blocked') {
      expect(mergedHint.message).toContain('title 不能为空');
      expect(mergedHint.message).toContain('mystery');
    }

    const { createScopedWriteMiddleware } = await import('./toolMiddleware');
    const mw = createScopedWriteMiddleware();
    const mwBlocked = await mw.run({
      toolName: 'notes.create_note',
      defaultRiskTier: 'tier_a',
      rawArgs: { content: 'API key: sk-1234567890abcdef1234' },
      normalizedArgs: { content: 'API key: sk-1234567890abcdef1234' },
      ctx: makeContext(),
      prepare: async () => ({
        ok: true,
        plan: {
          label: '写笔记',
          summary: 's',
          draftArgs: {},
          expectedVersions: [],
          execute: async () => ({ kind: 'ok', data: {}, summary: 'done' }),
        },
      }),
    });
    expect(mwBlocked).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

    // AI-157: converting to non-day time progress without currentCount initializes from current.timeSpent
    const { applyTaskChangesToRecord } = await import('./sharedToolUtils');
    const converted = applyTaskChangesToRecord(
      {
        id: 't-conv',
        title: '写作项目',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'single',
        planDate: '2026-10-18',
        timeSpent: 47.6,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      } as unknown as Parameters<typeof applyTaskChangesToRecord>[0],
      { dateMode: 'progress', progressConfig: { type: 'time', total: 120, unit: '分钟' } },
      '2026-10-18T10:00:00.000Z',
      0,
      '2026-10-18',
    );
    expect(converted.progressConfig?.currentCount).toBe(48);
  });

  it('A-TL-10: catches exceptions thrown during validateArgs and enforces depth + cycle guards on credential/settings scans', async () => {
    const throwingValidateTool = makeTool('demo.throwing_validate', {
      readOnly: false,
      validateArgs: () => {
        throw new Error('unexpected validator crash');
      },
      execute: async () => ({ kind: 'ok', data: {}, summary: 'unreachable' }),
    });
    const bus = createAgentToolRegistry([throwingValidateTool]);
    const res = await bus.executeToolCall(
      { id: 'tv-1', name: 'demo.throwing_validate', args: { a: 1 } },
      makeContext(),
    );
    expect(res).toMatchObject({ kind: 'blocked', code: 'error', recoverable: true });

    // Deeply nested object (> 12 levels) does not throw and stops at depth limit
    let deepArgs: Record<string, unknown> = { secret: 'sk-proj-TooDeepToScan1234567890' };
    for (let i = 0; i < 16; i += 1) {
      deepArgs = { nested: deepArgs };
    }
    expect(findSensitiveCredentialInArgs(deepArgs).matched).toBe(false);

    // Circular reference & deep nesting in findSensitiveSettingsField must not stack overflow
    const circular: Record<string, unknown> = { theme: 'dark' };
    circular.self = circular;
    expect(findSensitiveSettingsField(circular)).toBeNull();
    let deepSettings: Record<string, unknown> = { apiKey: 'hidden' };
    for (let i = 0; i < 16; i += 1) {
      deepSettings = { child: deepSettings };
    }
    expect(findSensitiveSettingsField(deepSettings)).toBeNull();
  });

  it('R2-AI-05: scans raw ArrayBuffer arguments for sensitive credentials while allowing benign payloads', async () => {
    const secretBytes = new TextEncoder().encode('sk-proj-ArrayBufferSecret1234567890');
    const secretBuffer = new ArrayBuffer(secretBytes.byteLength);
    new Uint8Array(secretBuffer).set(secretBytes);

    const benignBytes = new TextEncoder().encode('普通待办内容');
    const benignBuffer = new ArrayBuffer(benignBytes.byteLength);
    new Uint8Array(benignBuffer).set(benignBytes);

    expect(findSensitiveCredentialInArgs({ payload: secretBuffer }).matched).toBe(true);
    expect(findSensitiveCredentialInArgs({ payload: benignBuffer }).matched).toBe(false);

    const writeSpy = vi.fn(async () => ({ kind: 'ok' as const, data: {}, summary: 'written' }));
    const bus = createAgentToolRegistry([
      makeTool('custom.binary_write', {
        riskTier: 'tier_a',
        readOnly: false,
        definition: {
          name: 'custom.binary_write',
          description: 'binary write',
          parameters: { type: 'object', additionalProperties: true },
        },
        execute: writeSpy,
      }),
    ]);
    const blocked = await bus.executeToolCall(
      { id: 'ab-secret', name: 'custom.binary_write', args: { raw: secretBuffer } },
      makeContext(),
    );
    expect(blocked).toMatchObject({ kind: 'blocked', code: 'permission_denied', recoverable: false });
    expect(writeSpy).not.toHaveBeenCalled();
  });
});
