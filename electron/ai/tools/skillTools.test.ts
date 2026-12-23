// @vitest-environment node
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import {
  createRunSkillState,
  getEffectiveAllowedTools,
  loadSkillCatalog,
} from '../skills/skillLoader';
import type { RunSkillState } from '../skills/skillTypes';
import { createNotesTools } from './notesTools';
import { createReadTools } from './readTools';
import { createSkillTools } from './skillTools';
import type { AgentToolContext } from './toolContract';
import { createAgentToolRegistry } from './toolRegistry';
import { createWriteTools } from './writeTools';

const makeContext = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-skill-1',
  sessionId: 'session-skill-1',
  nowIso: '2026-12-11T10:00:00.000Z',
  userInput: '帮我做这周复盘',
  ...overrides,
});

const createMinimalSnapshot = (): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  countdowns: [],
  courses: [],
  semesters: [],
  courseExceptions: [],
  progressRecords: [],
  weeklyReviews: [],
  journals: {},
});

describe('skillTools', () => {
  it('registers skills.load and skills.read_reference as read-only tools in deterministic order', () => {
    const catalog = loadSkillCatalog();
    const state = createRunSkillState();
    const skillTools = createSkillTools({
      catalog,
      getRunSkillState: () => state,
    });

    expect(skillTools).toHaveLength(2);
    for (const tool of skillTools) {
      expect(tool.riskTier).toBe('read');
      expect(tool.readOnly).toBe(true);
    }

    const registry = createAgentToolRegistry(skillTools);
    expect(registry.listDefinitions().map((d) => d.name)).toEqual([
      'skills.load',
      'skills.read_reference',
    ]);
  });

  it('loads skill body via skills.load, emits onSkillLoaded once, and handles idempotent reload', async () => {
    const catalog = loadSkillCatalog();
    const stateMap = new Map<string, RunSkillState>();
    const onSkillLoaded = vi.fn();

    const registry = createAgentToolRegistry(
      createSkillTools({
        catalog,
        getRunSkillState: (runId) => {
          let existing = stateMap.get(runId);
          if (!existing) {
            existing = createRunSkillState('neutral');
            stateMap.set(runId, existing);
          }
          return existing;
        },
        onSkillLoaded,
      }),
    );

    const firstOutcome = await registry.executeToolCall(
      { id: 'c1', name: 'skills.load', args: { name: 'reflection-and-insights' } },
      makeContext(),
    );

    expect(firstOutcome.kind).toBe('ok');
    if (firstOutcome.kind === 'ok') {
      expect(firstOutcome.data).toMatchObject({
        name: 'reflection-and-insights',
        category: 'analysis',
        composability: 'primary',
        references: ['weekly-template.md'],
        alreadyActive: false,
      });
      const payload = firstOutcome.data as { body: string; effectiveAllowedTools: string[] | null };
      expect(payload.body).toContain('weekly-template.md');
      expect(payload.body).toContain('并行批量');
      expect(payload.effectiveAllowedTools).toBeNull();
    }
    expect(onSkillLoaded).toHaveBeenCalledTimes(1);
    expect(onSkillLoaded.mock.calls[0]?.[0]).toBe('run-skill-1');
    expect(onSkillLoaded.mock.calls[0]?.[1]).toMatchObject({
      name: 'reflection-and-insights',
      category: 'analysis',
      composability: 'primary',
    });

    const reloadOutcome = await registry.executeToolCall(
      { id: 'c2', name: 'skills.load', args: { name: 'reflection-and-insights' } },
      makeContext(),
    );
    expect(reloadOutcome.kind).toBe('ok');
    if (reloadOutcome.kind === 'ok') {
      expect(reloadOutcome.data).toMatchObject({
        name: 'reflection-and-insights',
        alreadyActive: true,
      });
    }
    expect(onSkillLoaded).toHaveBeenCalledTimes(1);
  });

  it('blocks unknown or retired-alias skills, invalid args, competing primary skills, and distressed emotion-guarded overlays', async () => {
    const baseCatalog = loadSkillCatalog();
    const emotionalBase = baseCatalog.byName.get('emotional-support')!;
    const syntheticGuardedOverlay = {
      ...emotionalBase,
      summary: {
        ...emotionalBase.summary,
        name: 'custom-guarded-overlay',
        title: '高强度排版模式',
        composability: 'overlay' as const,
      },
      forbidWithEmotion: ['distressed', 'crisis'] as const,
      maxEmotionAllowed: 'stressed' as const,
    };
    const byName = new Map(baseCatalog.byName);
    byName.set('custom-guarded-overlay', {
      ...syntheticGuardedOverlay,
      forbidWithEmotion: [...syntheticGuardedOverlay.forbidWithEmotion],
    });
    const catalog = {
      ...baseCatalog,
      byName,
      skills: [...baseCatalog.skills, byName.get('custom-guarded-overlay')!],
    };
    const states = new Map<string, RunSkillState>([
      ['run-normal', createRunSkillState('neutral')],
      ['run-distressed', createRunSkillState('distressed')],
      ['run-support', createRunSkillState('stressed')],
    ]);
    const onSkillLoaded = vi.fn();

    const registry = createAgentToolRegistry(
      createSkillTools({
        catalog,
        getRunSkillState: (runId) => states.get(runId) ?? createRunSkillState('neutral'),
        onSkillLoaded,
      }),
    );

    const invalidArgs = await registry.executeToolCall(
      { id: 'i1', name: 'skills.load', args: { name: '   ' } },
      makeContext({ runId: 'run-normal' }),
    );
    expect(invalidArgs).toMatchObject({
      kind: 'blocked',
      code: 'invalid_args',
      recoverable: true,
    });

    const unknownSkill = await registry.executeToolCall(
      { id: 'u1', name: 'skills.load', args: { name: 'missing-skill' } },
      makeContext({ runId: 'run-normal' }),
    );
    expect(unknownSkill).toMatchObject({
      kind: 'blocked',
      code: 'not_found',
      recoverable: true,
    });

    // Retired legacy skill aliases are no longer resolved
    const retiredAlias = await registry.executeToolCall(
      { id: 'u2', name: 'skills.load', args: { name: 'periodic-reflection' } },
      makeContext({ runId: 'run-normal' }),
    );
    expect(retiredAlias).toMatchObject({
      kind: 'blocked',
      code: 'not_found',
      recoverable: true,
    });

    // Activate first primary skill
    expect(
      (
        await registry.executeToolCall(
          { id: 'p1', name: 'skills.load', args: { name: 'planning-and-study' } },
          makeContext({ runId: 'run-normal' }),
        )
      ).kind,
    ).toBe('ok');

    // Competing second primary skill is blocked
    const competingPrimary = await registry.executeToolCall(
      { id: 'p2', name: 'skills.load', args: { name: 'reflection-and-insights' } },
      makeContext({ runId: 'run-normal' }),
    );
    expect(competingPrimary).toMatchObject({
      kind: 'blocked',
      code: 'error',
      recoverable: false,
    });

    // Distressed emotion blocks emotion-guarded overlay
    const distressedOverlay = await registry.executeToolCall(
      { id: 'd1', name: 'skills.load', args: { name: 'custom-guarded-overlay' } },
      makeContext({ runId: 'run-distressed' }),
    );
    expect(distressedOverlay).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });

    // emotional-support + second overlay cannot stack
    expect(
      (
        await registry.executeToolCall(
          { id: 'e1', name: 'skills.load', args: { name: 'emotional-support' } },
          makeContext({ runId: 'run-support' }),
        )
      ).kind,
    ).toBe('ok');
    const stackedOverlay = await registry.executeToolCall(
      { id: 'e2', name: 'skills.load', args: { name: 'custom-guarded-overlay' } },
      makeContext({ runId: 'run-support' }),
    );
    expect(stackedOverlay).toMatchObject({
      kind: 'blocked',
      code: 'error',
      recoverable: false,
    });
  });

  it('enforces read-only allowed-tools narrowing across real read/write/notes tools after loading emotional-support', async () => {
    const catalog = loadSkillCatalog();
    const state = createRunSkillState('stressed');
    const snapshot = createMinimalSnapshot();
    const mutateSpy = vi.fn(async () => undefined);

    const bus = createAgentToolRegistry([
      ...createReadTools({ getSnapshot: () => snapshot }),
      ...createWriteTools({
        getSnapshot: () => snapshot,
        mutateDB: mutateSpy as never,
      }),
      ...createNotesTools({ getNotesRoot: () => tmpdir() }),
      ...createSkillTools({
        catalog,
        getRunSkillState: () => state,
      }),
    ]);

    expect(
      (
        await bus.executeToolCall(
          { id: 's1', name: 'skills.load', args: { name: 'planning-and-study' } },
          makeContext({ allowedTools: getEffectiveAllowedTools(state) ?? undefined }),
        )
      ).kind,
    ).toBe('ok');
    expect(getEffectiveAllowedTools(state)).toBeNull();

    expect(
      (
        await bus.executeToolCall(
          { id: 's2', name: 'skills.load', args: { name: 'emotional-support' } },
          makeContext({ allowedTools: getEffectiveAllowedTools(state) ?? undefined }),
        )
      ).kind,
    ).toBe('ok');

    const activeAllowed = getEffectiveAllowedTools(state)!;
    expect(activeAllowed.has('task.create')).toBe(false);
    expect(activeAllowed.has('tasks.batch_reschedule')).toBe(false);
    expect(activeAllowed.has('notes.create_note')).toBe(false);
    expect(activeAllowed.has('web.search')).toBe(false);
    expect(activeAllowed.has('patterns.correlate')).toBe(true);
    expect(activeAllowed.has('planning.get_energy_budget')).toBe(true);
    expect(activeAllowed.has('chat.search_history')).toBe(true);

    const blockedTaskWrite = await bus.executeToolCall(
      { id: 'w1', name: 'task.create', args: { title: '强制安排任务' } },
      makeContext({ allowedTools: activeAllowed }),
    );
    expect(blockedTaskWrite).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });

    const blockedNoteWrite = await bus.executeToolCall(
      {
        id: 'w2',
        name: 'notes.create_note',
        args: { relativePath: 'test.md', content: 'hi' },
      },
      makeContext({ allowedTools: activeAllowed }),
    );
    expect(blockedNoteWrite).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });

    const allowedRead = await bus.executeToolCall(
      { id: 'r1', name: 'context.get_daily_snapshot', args: { date: '2026-12-11' } },
      makeContext({ allowedTools: activeAllowed }),
    );
    expect(allowedRead.kind).toBe('ok');
    expect(mutateSpy).not.toHaveBeenCalled();
  });

  it('reads Level 3 reference files cleanly and blocks traversal attempts with path_denied', async () => {
    const catalog = loadSkillCatalog();
    const state = createRunSkillState('neutral');

    const registry = createAgentToolRegistry(
      createSkillTools({
        catalog,
        getRunSkillState: () => state,
      }),
    );

    const okWeekly = await registry.executeToolCall(
      {
        id: 'ref1',
        name: 'skills.read_reference',
        args: { skillName: 'reflection-and-insights', fileName: 'weekly-template.md' },
      },
      makeContext(),
    );
    expect(okWeekly.kind).toBe('ok');
    if (okWeekly.kind === 'ok') {
      expect(okWeekly.data).toMatchObject({
        skillName: 'reflection-and-insights',
        fileName: 'weekly-template.md',
      });
      expect((okWeekly.data as { content: string }).content).toContain('本周真实足迹');
    }

    const traversalPayloads = [
      '../SKILL.md',
      '..\\SKILL.md',
      'nested/weekly-template.md',
      'nested\\weekly-template.md',
      '/etc/passwd.md',
      'C:\\temp\\evil.md',
      'weekly-template.md\0.txt',
      'weekly-template.txt',
      '.hidden.md',
    ];
    for (const fileName of traversalPayloads) {
      const blockedOutcome = await registry.executeToolCall(
        {
          id: `bad-${fileName}`,
          name: 'skills.read_reference',
          args: { skillName: 'reflection-and-insights', fileName },
        },
        makeContext(),
      );
      expect(blockedOutcome, `expected path_denied for ${fileName}`).toMatchObject({
        kind: 'blocked',
        code: 'path_denied',
        recoverable: false,
      });
    }

    const notFound = await registry.executeToolCall(
      {
        id: 'ref-missing',
        name: 'skills.read_reference',
        args: { skillName: 'reflection-and-insights', fileName: 'unknown-template.md' },
      },
      makeContext(),
    );
    expect(notFound).toMatchObject({
      kind: 'blocked',
      code: 'not_found',
      recoverable: true,
    });
  });

  it('respects aborted signals and ctx.allowedTools restriction', async () => {
    const catalog = loadSkillCatalog();
    const state = createRunSkillState('neutral');
    const skillTools = createSkillTools({
      catalog,
      getRunSkillState: () => state,
    });
    const registry = createAgentToolRegistry(skillTools);
    const skillsLoadTool = skillTools.find((tool) => tool.definition.name === 'skills.load')!;
    const skillsReadRefTool = skillTools.find((tool) => tool.definition.name === 'skills.read_reference')!;

    const controller = new AbortController();
    controller.abort();
    const abortedRes = await registry.executeToolCall(
      { id: 'a1', name: 'skills.load', args: { name: 'reflection-and-insights' } },
      makeContext({ signal: controller.signal }),
    );
    expect(abortedRes).toMatchObject({
      kind: 'blocked',
      code: 'error',
      recoverable: false,
    });

    const disallowedRes = await registry.executeToolCall(
      { id: 'd1', name: 'skills.load', args: { name: 'reflection-and-insights' } },
      makeContext({ allowedTools: new Set(['context.get_daily_snapshot']) }),
    );
    expect(disallowedRes).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });
    if (disallowedRes.kind === 'blocked') {
      expect(disallowedRes.message).toContain('准备回复方法');
      expect(disallowedRes.message).not.toContain('skills.load');
    }

    // Directly exercise skillTools.ts isToolAllowedByRunOrCtx (both ctx.allowedTools & run state branches)
    const directCtxBlocked = await skillsLoadTool.execute(
      { name: 'reflection-and-insights' },
      makeContext({ allowedTools: new Set(['context.get_daily_snapshot']) }),
    );
    expect(directCtxBlocked).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });
    if (directCtxBlocked.kind === 'blocked') {
      expect(directCtxBlocked.message).toContain('准备回复方法');
      expect(directCtxBlocked.message).not.toContain('skills.load');
    }

    state.effectiveAllowedTools = new Set(['context.get_daily_snapshot']);
    const runScopeBlockedLoad = await registry.executeToolCall(
      { id: 'd2', name: 'skills.load', args: { name: 'reflection-and-insights' } },
      makeContext(),
    );
    expect(runScopeBlockedLoad).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });
    if (runScopeBlockedLoad.kind === 'blocked') {
      expect(runScopeBlockedLoad.message).toContain('准备回复方法');
      expect(runScopeBlockedLoad.message).not.toContain('skills.load');
    }

    const runScopeBlockedRef = await skillsReadRefTool.execute(
      { skillName: 'reflection-and-insights', fileName: 'weekly-template.md' },
      makeContext(),
    );
    expect(runScopeBlockedRef).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });
    if (runScopeBlockedRef.kind === 'blocked') {
      expect(runScopeBlockedRef.message).toContain('查看排版示例');
      expect(runScopeBlockedRef.message).not.toContain('skills.read_reference');
    }
  });
});
