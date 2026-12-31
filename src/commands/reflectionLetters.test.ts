import { describe, expect, it, vi } from 'vitest';
import type { ReflectionLetter } from '../types';
import { createReflectionLetterCommands } from './reflectionLetters';

const baseObservation = {
  dimension: 'sleep' as const,
  text: '本周入睡时间整体比上周提前。',
  dataStatus: 'sufficient' as const,
  evidence: ['睡眠记录 03-09 至 03-15：7 天中 6 天有记录'],
};

describe('reflection letter commands', () => {
  it('saves a new letter with S1-local privacy level and suggested action status', async () => {
    const writeAll = vi.fn();
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => [],
        writeAll: async (letters) => {
          writeAll(letters);
          return letters;
        },
      },
      createId: () => 'letter-new',
    });

    const result = await commands.saveReflectionLetter(
      {
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T12:00:00.000Z',
        providerModel: 'demo-model',
        observations: [baseObservation],
        suggestedAction: { title: '下周尝试 23:30 前入睡', note: '只调前 15 分钟' },
        encouragement: '你已经连续记录了 6 天睡眠，这本身就很了不起。',
        derivedFrom: ['sleepRecords', 'tasks', 'journals'],
      },
      '2026-03-15T12:00:00.000Z',
    );

    expect(result.created).toBe(true);
    expect(result.letter).toMatchObject({
      id: 'letter-new',
      weekStart: '2026-03-09',
      privacyLevel: 'S1-local',
      derivedFrom: ['sleepRecords', 'tasks', 'journals'],
      suggestedAction: {
        title: '下周尝试 23:30 前入睡',
        status: 'suggested',
      },
    });
    expect(writeAll).toHaveBeenCalledTimes(1);
  });

  it('honors an explicit input id for conversation-driven creation and keeps week upsert priority', async () => {
    let storedLetters: ReflectionLetter[] = [];
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => storedLetters,
        writeAll: async (letters) => {
          storedLetters = letters;
          return letters;
        },
      },
      createId: () => 'letter-auto',
    });

    const created = await commands.saveReflectionLetter(
      {
        id: 'letter-from-orchestrator',
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T12:00:00.000Z',
        observations: [baseObservation],
        suggestedAction: { title: '建议' },
        encouragement: '加油',
        derivedFrom: [],
      },
      '2026-03-15T12:00:00.000Z',
    );
    expect(created.letter.id).toBe('letter-from-orchestrator');

    // 同窗口重新生成仍按 weekStart upsert（不产生新 id），显式 id 不参与窗口匹配。
    const regenerated = await commands.saveReflectionLetter(
      {
        id: 'letter-different-id',
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T18:00:00.000Z',
        observations: [baseObservation],
        suggestedAction: { title: '新建议' },
        encouragement: '加油',
        derivedFrom: [],
      },
      '2026-03-15T18:00:00.000Z',
    );
    expect(regenerated.created).toBe(false);
    expect(regenerated.letter.id).toBe('letter-from-orchestrator');
    expect(storedLetters).toHaveLength(1);
  });

  it('archives confirmed active letter of the same week and preserves previousConfirmedTaskId when regenerated', async () => {
    const existing: ReflectionLetter = {
      id: 'letter-existing',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      generatedAt: '2026-03-14T12:00:00.000Z',
      observations: [baseObservation],
      suggestedAction: { title: '旧建议', status: 'confirmed', confirmedTaskId: 'task-1' },
      encouragement: '旧鼓励',
      privacyLevel: 'S1-local',
      derivedFrom: ['sleepRecords'],
      createdAt: '2026-03-14T12:00:00.000Z',
      updatedAt: '2026-03-14T12:00:00.000Z',
      deletedAt: null,
    };
    const writeAll = vi.fn();
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => [existing],
        writeAll: async (letters) => {
          writeAll(letters);
          return letters;
        },
      },
      createId: () => 'letter-new',
    });

    const result = await commands.saveReflectionLetter(
      {
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T12:00:00.000Z',
        observations: [baseObservation],
        suggestedAction: { title: '新建议' },
        encouragement: '新鼓励',
        derivedFrom: ['sleepRecords'],
      },
      '2026-03-15T12:00:00.000Z',
    );

    expect(result.created).toBe(true);
    expect(result.letter.id).toBe('letter-new');
    expect(result.letter.suggestedAction.status).toBe('suggested');
    expect(result.letter.suggestedAction.previousConfirmedTaskId).toBe('task-1');
    expect(result.letters).toHaveLength(2);
    const archived = result.letters.find((item) => item.id === 'letter-existing');
    expect(archived?.deletedAt).toBe('2026-03-15T12:00:00.000Z');
    expect(archived?.suggestedAction.confirmedTaskId).toBe('task-1');
    expect(writeAll).toHaveBeenCalledWith(result.letters);
  });

  it('overwrites an unconfirmed suggested letter of the same week in place', async () => {
    const existing: ReflectionLetter = {
      id: 'letter-suggested',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      generatedAt: '2026-03-14T12:00:00.000Z',
      observations: [baseObservation],
      suggestedAction: { title: '旧建议', status: 'suggested' },
      encouragement: '旧鼓励',
      privacyLevel: 'S1-local',
      derivedFrom: ['sleepRecords'],
      createdAt: '2026-03-14T12:00:00.000Z',
      updatedAt: '2026-03-14T12:00:00.000Z',
      deletedAt: null,
    };
    const writeAll = vi.fn();
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => [existing],
        writeAll: async (letters) => {
          writeAll(letters);
          return letters;
        },
      },
      createId: () => 'letter-new',
    });

    const result = await commands.saveReflectionLetter(
      {
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T12:00:00.000Z',
        observations: [baseObservation],
        suggestedAction: { title: '新建议' },
        encouragement: '新鼓励',
        derivedFrom: ['sleepRecords'],
      },
      '2026-03-15T12:00:00.000Z',
    );

    expect(result.created).toBe(false);
    expect(result.letter.id).toBe('letter-suggested');
    expect(result.letter.suggestedAction.status).toBe('suggested');
    expect(writeAll).toHaveBeenCalledWith([result.letter]);
  });

  it('finds the active letter by week and lists active letters newest first', async () => {
    const older: ReflectionLetter = {
      id: 'letter-old',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T12:00:00.000Z',
      observations: [],
      suggestedAction: { title: '旧周建议', status: 'rejected' },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-08T12:00:00.000Z',
      updatedAt: '2026-03-08T12:00:00.000Z',
      deletedAt: null,
    };
    const current: ReflectionLetter = {
      ...older,
      id: 'letter-current',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
    };
    const deleted: ReflectionLetter = {
      ...older,
      id: 'letter-deleted',
      deletedAt: '2026-03-09T00:00:00.000Z',
    };

    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => [older, current, deleted],
        writeAll: async () => [],
      },
    });

    await expect(commands.getReflectionLetterByWeek('2026-03-09')).resolves.toMatchObject({
      id: 'letter-current',
    });
    await expect(commands.getReflectionLetterByWeek('2026-02-30' as string)).resolves.toBeUndefined();
    await expect(commands.listActiveReflectionLetters()).resolves.toEqual([current, older]);
  });

  it('updates the action status without touching other letter content', async () => {
    const letter: ReflectionLetter = {
      id: 'letter-1',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      generatedAt: '2026-03-15T12:00:00.000Z',
      observations: [baseObservation],
      suggestedAction: { title: '下周尝试 23:30 前入睡', status: 'suggested' },
      encouragement: '继续加油',
      privacyLevel: 'S1-local',
      derivedFrom: ['sleepRecords'],
      createdAt: '2026-03-15T12:00:00.000Z',
      updatedAt: '2026-03-15T12:00:00.000Z',
      deletedAt: null,
    };
    const writeAll = vi.fn();
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => [letter],
        writeAll: async (letters) => {
          writeAll(letters);
          return letters;
        },
      },
    });

    const result = await commands.updateReflectionLetterAction(
      'letter-1',
      { status: 'confirmed', confirmedTaskId: 'task-42' },
      '2026-03-16T09:00:00.000Z',
    );

    expect(result.changed).toBe(true);
    expect(result.letter?.suggestedAction).toEqual({
      title: '下周尝试 23:30 前入睡',
      status: 'confirmed',
      confirmedTaskId: 'task-42',
    });
    expect(result.letter?.observations).toEqual(letter.observations);
    expect(result.letter?.encouragement).toBe('继续加油');
  });

  it('soft-deletes a letter and reports no change for unknown ids', async () => {
    const letter: ReflectionLetter = {
      id: 'letter-1',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      generatedAt: '2026-03-15T12:00:00.000Z',
      observations: [],
      suggestedAction: { title: '建议', status: 'suggested' },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-15T12:00:00.000Z',
      updatedAt: '2026-03-15T12:00:00.000Z',
      deletedAt: null,
    };
    let storedLetters: ReflectionLetter[] = [letter];
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => storedLetters,
        writeAll: async (letters) => {
          storedLetters = letters;
          return letters;
        },
      },
    });

    const deleted = await commands.softDeleteReflectionLetter(
      'letter-1',
      '2026-03-17T09:00:00.000Z',
    );
    expect(deleted.changed).toBe(true);
    expect(deleted.letter?.deletedAt).toBe('2026-03-17T09:00:00.000Z');

    const again = await commands.softDeleteReflectionLetter('letter-1');
    expect(again.changed).toBe(false);

    const unknown = await commands.softDeleteReflectionLetter('letter-missing');
    expect(unknown.changed).toBe(false);
  });

  it('persists the AI operation digest on save and drops it on regeneration without one', async () => {
    const digest = {
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      summary: '本周 AI 共执行 1 项操作（自动 0 项 / 需确认 1 项）',
      items: [
        {
          commandLabel: '新建任务',
          resultSummary: '已创建任务「早睡」',
          executedAt: '2026-03-10T09:00:00.000Z',
          executor: 'user-confirmed' as const,
          undone: false,
        },
      ],
    };
    let storedLetters: ReflectionLetter[] = [];
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => storedLetters,
        writeAll: async (letters) => {
          storedLetters = letters;
          return letters;
        },
      },
      createId: () => 'letter-1',
    });

    const saved = await commands.saveReflectionLetter(
      {
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T12:00:00.000Z',
        observations: [baseObservation],
        suggestedAction: { title: '下周尝试 23:30 前入睡' },
        encouragement: '继续加油',
        derivedFrom: ['sleepRecords'],
        aiOperationDigest: digest,
      },
      '2026-03-15T12:00:00.000Z',
    );
    expect(saved.letter.aiOperationDigest).toEqual(digest);

    const regenerated = await commands.saveReflectionLetter(
      {
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T18:00:00.000Z',
        observations: [baseObservation],
        suggestedAction: { title: '下周尝试 23:30 前入睡' },
        encouragement: '继续加油',
        derivedFrom: ['sleepRecords'],
      },
      '2026-03-15T18:00:00.000Z',
    );
    expect(regenerated.letter.aiOperationDigest).toBeUndefined();
  });

  it('supports the action execution id patch and clearing it on undo', async () => {
    const letter: ReflectionLetter = {
      id: 'letter-1',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      generatedAt: '2026-03-15T12:00:00.000Z',
      observations: [baseObservation],
      suggestedAction: { title: '下周尝试 23:30 前入睡', status: 'suggested' },
      encouragement: '继续加油',
      privacyLevel: 'S1-local',
      derivedFrom: ['sleepRecords'],
      createdAt: '2026-03-15T12:00:00.000Z',
      updatedAt: '2026-03-15T12:00:00.000Z',
      deletedAt: null,
    };
    let storedLetters: ReflectionLetter[] = [letter];
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => storedLetters,
        writeAll: async (letters) => {
          storedLetters = letters;
          return letters;
        },
      },
    });

    const confirmed = await commands.updateReflectionLetterAction(
      'letter-1',
      {
        status: 'confirmed',
        confirmedTaskId: 'task-42',
        actionExecutionId: 'execution-1',
      },
      '2026-03-16T09:00:00.000Z',
    );
    expect(confirmed.letter?.suggestedAction).toMatchObject({
      status: 'confirmed',
      confirmedTaskId: 'task-42',
      actionExecutionId: 'execution-1',
    });

    const undone = await commands.updateReflectionLetterAction(
      'letter-1',
      {
        status: 'suggested',
        confirmedTaskId: undefined,
        actionExecutionId: undefined,
      },
      '2026-03-16T10:00:00.000Z',
    );
    expect(undone.letter?.suggestedAction).toEqual({
      title: '下周尝试 23:30 前入睡',
      status: 'suggested',
    });
  });

  it('CAL-22: keeps active letter sorting deterministic (strict weak ordering) when weekStart matches', async () => {
    const first: ReflectionLetter = {
      id: 'letter-a',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      generatedAt: '2026-03-15T12:00:00.000Z',
      observations: [],
      suggestedAction: { title: 'A', status: 'suggested' },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-15T12:00:00.000Z',
      updatedAt: '2026-03-15T12:00:00.000Z',
      deletedAt: null,
    };
    const second: ReflectionLetter = { ...first, id: 'letter-b' };
    const newest: ReflectionLetter = {
      ...first,
      id: 'letter-new',
      weekStart: '2026-03-16',
      weekEnd: '2026-03-22',
    };
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => [first, newest, second],
        writeAll: async () => [],
      },
    });

    const sorted = await commands.listActiveReflectionLetters();
    expect(sorted.map((item) => item.id)).toEqual(['letter-new', 'letter-a', 'letter-b']);
  });

  it('preserves previousConfirmedTaskId across 3rd-generation regeneration when gen-2 was rewritten without a new task', async () => {
    let store: ReflectionLetter[] = [
      {
        id: 'letter-gen2',
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T12:00:00.000Z',
        observations: [],
        suggestedAction: {
          title: '第二版建议',
          status: 'rewritten',
          rewrittenTitle: '改写但未建新任务',
          previousConfirmedTaskId: 'task-from-gen1',
        },
        encouragement: '加油',
        privacyLevel: 'S1-local',
        derivedFrom: [],
        createdAt: '2026-03-15T12:00:00.000Z',
        updatedAt: '2026-03-15T13:00:00.000Z',
        deletedAt: null,
      },
    ];
    const commands = createReflectionLetterCommands({
      repository: {
        readAll: async () => store,
        writeAll: async (next) => {
          store = next;
          return store;
        },
      },
      createId: () => 'letter-gen3',
    });

    const saved = await commands.saveReflectionLetter(
      {
        weekStart: '2026-03-09',
        weekEnd: '2026-03-15',
        generatedAt: '2026-03-15T14:00:00.000Z',
        observations: [],
        suggestedAction: { title: '第三版建议' },
        encouragement: '继续努力',
        derivedFrom: [],
      },
      '2026-03-15T14:00:00.000Z',
    );
    expect(saved.letter.suggestedAction.previousConfirmedTaskId).toBe('task-from-gen1');
  });
});
