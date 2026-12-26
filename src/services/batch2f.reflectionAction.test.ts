import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReflectionLetter, Task } from '../types';
import type { ReflectionLetterRepository } from '../repositories/reflectionLetterRepository';

const mocks = vi.hoisted(() => ({
  listActiveReflectionLetters: vi.fn(),
  updateReflectionLetterAction: vi.fn(),
  saveTask: vi.fn(),
  softDeleteTask: vi.fn(),
  readSettingsSnapshot: vi.fn(),
}));

vi.mock('../commands/reflectionLetters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../commands/reflectionLetters')>();
  return {
    ...actual,
    listActiveReflectionLetters: mocks.listActiveReflectionLetters,
    updateReflectionLetterAction: mocks.updateReflectionLetterAction,
  };
});

vi.mock('../commands/tasks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../commands/tasks')>();
  return {
    ...actual,
    saveTask: mocks.saveTask,
    softDeleteTask: mocks.softDeleteTask,
  };
});

vi.mock('./settingsSnapshot', () => ({
  readSettingsSnapshot: mocks.readSettingsSnapshot,
}));

import { createReflectionLetterCommands } from '../commands/reflectionLetters';
import { confirmReflectionLetterAction } from './reflectionActionBridge';

const buildLetter = (overrides: Partial<ReflectionLetter> = {}): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: '2026-05-04',
  weekEnd: '2026-05-10',
  generatedAt: '2026-05-10T10:00:00.000Z',
  observations: [
    {
      dimension: 'task',
      text: '本周完成了核心任务',
      dataStatus: 'sufficient',
      evidence: ['完成 3 项'],
    },
  ],
  suggestedAction: {
    title: '每天早上预留 30 分钟深度工作',
    note: '保持专注节奏',
    status: 'suggested',
  },
  encouragement: '稳步前进',
  privacyLevel: 'S1-local',
  derivedFrom: ['tasks'],
  createdAt: '2026-05-10T10:00:00.000Z',
  updatedAt: '2026-05-10T10:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('Batch 2F AUD-068: reflection action rollback & same-week regeneration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readSettingsSnapshot.mockResolvedValue({ schedule: { dayStartHour: 0 } });
  });

  it('rolls back created task via softDeleteTask when updateReflectionLetterAction rejects', async () => {
    const letter = buildLetter();
    mocks.listActiveReflectionLetters.mockResolvedValue([letter]);
    mocks.saveTask.mockResolvedValue({
      task: { id: 'created-task-rollback-1', title: letter.suggestedAction.title } as Task,
    });
    mocks.updateReflectionLetterAction.mockRejectedValue(new Error('SQLite write failed'));
    mocks.softDeleteTask.mockResolvedValue({ changed: true });

    await expect(
      confirmReflectionLetterAction(letter, letter.suggestedAction.title, {
        sessionId: 'reflection-letter',
        messageId: 'msg-1',
        nowIso: '2026-05-10T12:00:00.000Z',
        dayStartHour: 0,
      }),
    ).rejects.toThrow('SQLite write failed');

    expect(mocks.saveTask).toHaveBeenCalledTimes(1);
    expect(mocks.softDeleteTask).toHaveBeenCalledWith(
      'created-task-rollback-1',
      '2026-05-10T12:00:00.000Z',
    );
  });

  it('archives prior confirmed same-week letter and preserves previousConfirmedTaskId when regenerated', async () => {
    let store: ReflectionLetter[] = [
      buildLetter({
        id: 'letter-old',
        generatedAt: '2026-05-10T09:00:00.000Z',
        suggestedAction: {
          title: '旧版行动',
          note: '旧版备注',
          status: 'confirmed',
          confirmedTaskId: 'task-confirmed-99',
          actionExecutionId: 'exec-99',
        },
      }),
    ];

    const repository: ReflectionLetterRepository = {
      readAll: async () => store,
      writeAll: async (letters) => {
        store = letters;
        return letters;
      },
    };

    let seq = 1;
    const commands = createReflectionLetterCommands({
      repository,
      createId: () => `letter-new-${seq++}`,
    });

    const res = await commands.saveReflectionLetter(
      {
        weekStart: '2026-05-04',
        weekEnd: '2026-05-10',
        generatedAt: '2026-05-10T18:00:00.000Z',
        observations: [
          {
            dimension: 'focus',
            text: '新版观察',
            dataStatus: 'sufficient',
            evidence: ['专注 120 分钟'],
          },
        ],
        suggestedAction: {
          title: '新版行动',
          note: '新版备注',
        },
        encouragement: '继续加油',
        derivedFrom: ['focus'],
      },
      '2026-05-10T18:00:00.000Z',
    );

    expect(res.created).toBe(true);
    expect(res.letter.id).toBe('letter-new-1');
    expect(res.letter.deletedAt).toBeNull();
    expect(res.letter.suggestedAction.status).toBe('suggested');
    expect(res.letter.suggestedAction.previousConfirmedTaskId).toBe('task-confirmed-99');
    expect(res.letter.suggestedAction.note).toContain('新版备注');
    expect(res.letter.suggestedAction.note).toContain('前一版复盘已写入过任务');

    const archivedOld = res.letters.find((item) => item.id === 'letter-old');
    expect(archivedOld).toBeDefined();
    expect(archivedOld?.deletedAt).toBe('2026-05-10T18:00:00.000Z');
    expect(archivedOld?.suggestedAction.status).toBe('confirmed');
    expect(archivedOld?.suggestedAction.confirmedTaskId).toBe('task-confirmed-99');
    expect(archivedOld?.suggestedAction.actionExecutionId).toBe('exec-99');

    const active = await commands.listActiveReflectionLetters();
    expect(active).toHaveLength(1);
    expect(active[0]?.id).toBe('letter-new-1');
  });

  it('archives prior rewritten same-week letter even if confirmedTaskId is omitted', async () => {
    let store: ReflectionLetter[] = [
      buildLetter({
        id: 'letter-rewritten',
        suggestedAction: {
          title: '原标题',
          rewrittenTitle: '用户改写标题',
          status: 'rewritten',
          actionExecutionId: 'exec-rewrite-1',
        },
      }),
    ];

    const repository: ReflectionLetterRepository = {
      readAll: async () => store,
      writeAll: async (letters) => {
        store = letters;
        return letters;
      },
    };

    const commands = createReflectionLetterCommands({
      repository,
      createId: () => 'letter-new-2',
    });

    const res = await commands.saveReflectionLetter(
      {
        id: 'letter-rewritten',
        weekStart: '2026-05-04',
        weekEnd: '2026-05-10',
        generatedAt: '2026-05-10T19:00:00.000Z',
        observations: [],
        suggestedAction: { title: '再次生成行动', note: '' },
        encouragement: '稳步前行',
        derivedFrom: ['tasks'],
      },
      '2026-05-10T19:00:00.000Z',
    );

    expect(res.created).toBe(true);
    expect(res.letter.id).not.toBe('letter-rewritten');
    const archivedOld = res.letters.find((item) => item.id === 'letter-rewritten');
    expect(archivedOld?.deletedAt).toBe('2026-05-10T19:00:00.000Z');
    expect(archivedOld?.suggestedAction.rewrittenTitle).toBe('用户改写标题');
  });

  it('keeps in-place overwrite when prior same-week letter is still suggested without confirmedTaskId', async () => {
    let store: ReflectionLetter[] = [buildLetter({ id: 'letter-suggested' })];
    const repository: ReflectionLetterRepository = {
      readAll: async () => store,
      writeAll: async (letters) => {
        store = letters;
        return letters;
      },
    };
    const commands = createReflectionLetterCommands({
      repository,
      createId: () => 'should-not-use',
    });

    const res = await commands.saveReflectionLetter(
      {
        weekStart: '2026-05-04',
        weekEnd: '2026-05-10',
        generatedAt: '2026-05-10T20:00:00.000Z',
        observations: [],
        suggestedAction: { title: '更新后建议', note: '新备注' },
        encouragement: '继续',
        derivedFrom: ['tasks'],
      },
      '2026-05-10T20:00:00.000Z',
    );

    expect(res.created).toBe(false);
    expect(res.letters).toHaveLength(1);
    expect(res.letter.id).toBe('letter-suggested');
    expect(res.letter.suggestedAction.title).toBe('更新后建议');
  });
});
