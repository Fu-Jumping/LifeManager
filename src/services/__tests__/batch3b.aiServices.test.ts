import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReflectionLetter } from '../../types';
import {
  AI_ASSISTANT_DRAFT_STORAGE_KEY,
  readLocalAIAssistantDraft,
  writeLocalAIAssistantDraft,
  type AIAssistantLocalDraftSnapshot,
} from '../aiAssistantDraftStorage';

const mockReflectionLetters = vi.hoisted(() => ({
  listActiveReflectionLetters: vi.fn(),
  updateReflectionLetterAction: vi.fn(),
}));

const mockTasks = vi.hoisted(() => ({
  saveTask: vi.fn(),
  softDeleteTask: vi.fn(),
}));

const mockDbSnapshot = vi.hoisted(() => ({
  readRawDbSnapshot: vi.fn(),
}));

const mockSettingsSnapshot = vi.hoisted(() => ({
  readSettingsSnapshot: vi.fn(),
}));

vi.mock('../../commands/reflectionLetters', () => ({
  listActiveReflectionLetters: mockReflectionLetters.listActiveReflectionLetters,
  updateReflectionLetterAction: mockReflectionLetters.updateReflectionLetterAction,
}));

vi.mock('../../commands/tasks', () => ({
  saveTask: mockTasks.saveTask,
  softDeleteTask: mockTasks.softDeleteTask,
}));

vi.mock('../dbSnapshot', () => ({
  readRawDbSnapshot: mockDbSnapshot.readRawDbSnapshot,
}));

vi.mock('../settingsSnapshot', () => ({
  readSettingsSnapshot: mockSettingsSnapshot.readSettingsSnapshot,
}));

import { undoReflectionLetterAction } from '../reflectionActionBridge';

const buildBaseDraft = (
  overrides: Partial<AIAssistantLocalDraftSnapshot> = {},
): AIAssistantLocalDraftSnapshot => ({
  savedAt: '2026-12-26T10:00:00.000Z',
  input: '',
  followUpInput: '',
  clarificationThread: { baseInput: '', followUps: [] },
  clarificationSelections: {},
  parseResult: null,
  ...overrides,
});

const buildReflectionLetter = (
  overrides: Partial<ReflectionLetter> = {},
): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: '2026-12-21',
  weekEnd: '2026-12-27',
  generatedAt: '2026-12-26T08:00:00.000Z',
  createdAt: '2026-12-26T08:00:00.000Z',
  updatedAt: '2026-12-26T09:00:00.000Z',
  observations: [],
  suggestedAction: {
    title: '整理下周待办',
    status: 'confirmed',
    confirmedTaskId: 'task-1',
  },
  encouragement: '继续保持',
  derivedFrom: ['tasks'],
  privacyLevel: 'S1-local',
  ...overrides,
});

describe('Batch 3B AUD-206: AI assistant draft storage & reflection rollback', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    mockDbSnapshot.readRawDbSnapshot.mockResolvedValue({ tasks: [] });
    mockSettingsSnapshot.readSettingsSnapshot.mockResolvedValue({ schedule: { dayStartHour: 0 } });
  });

  it('preserves trailing spaces and newlines on chatComposerText while treating whitespace-only as empty', () => {
    const rawComposerText = '帮我安排明天上午的工作   \n第二行待续  ';
    const written = writeLocalAIAssistantDraft(
      buildBaseDraft({ chatComposerText: rawComposerText }),
    );
    expect(written).toBe(true);

    const readBack = readLocalAIAssistantDraft();
    expect(readBack?.chatComposerText).toBe(rawComposerText);

    const cleared = writeLocalAIAssistantDraft(
      buildBaseDraft({ chatComposerText: '   \n  ' }),
    );
    expect(cleared).toBe(true);
    expect(readLocalAIAssistantDraft()).toBeNull();
  });

  it('backs up corrupt JSON draft storage to :corrupt-backup before removing the main key', () => {
    const corruptPayload = '{not-valid-json';
    window.localStorage.setItem(AI_ASSISTANT_DRAFT_STORAGE_KEY, corruptPayload);

    const snapshot = readLocalAIAssistantDraft();

    expect(snapshot).toBeNull();
    expect(window.localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
    expect(
      window.localStorage.getItem(`${AI_ASSISTANT_DRAFT_STORAGE_KEY}:corrupt-backup`),
    ).toBe(corruptPayload);
  });

  it.each([
    {
      name: 'uses updateResult.letter.updatedAt when returned by updateReflectionLetterAction',
      returnedUpdatedAt: '2026-12-26T10:00:00.500Z',
      expectedUpdatedAt: '2026-12-26T10:00:00.500Z',
    },
    {
      name: 'falls back to undoIso when updateResult.letter is omitted by mock/implementation',
      returnedUpdatedAt: undefined,
      expectedUpdatedAt: '2026-12-26T10:00:00.000Z',
    },
  ])(
    'undoReflectionLetterAction passes expected CAS guard during softDeleteTask failure rollback ($name)',
    async ({ returnedUpdatedAt, expectedUpdatedAt }) => {
      const letter = buildReflectionLetter();
      const undoIso = '2026-12-26T10:00:00.000Z';
      mockReflectionLetters.listActiveReflectionLetters.mockResolvedValue([letter]);
      mockReflectionLetters.updateReflectionLetterAction
        .mockResolvedValueOnce(
          returnedUpdatedAt
            ? { changed: true, letter: { ...letter, updatedAt: returnedUpdatedAt } }
            : { changed: true },
        )
        .mockResolvedValueOnce({ changed: true });
      mockTasks.softDeleteTask.mockRejectedValueOnce(new Error('disk failure'));

      await expect(undoReflectionLetterAction(letter, undoIso)).rejects.toThrow('disk failure');

      expect(mockReflectionLetters.updateReflectionLetterAction).toHaveBeenCalledTimes(2);
      const rollbackCall = mockReflectionLetters.updateReflectionLetterAction.mock.calls[1];
      expect(rollbackCall?.[0]).toBe(letter.id);
      expect(rollbackCall?.[1]).toMatchObject({
        status: 'confirmed',
        confirmedTaskId: 'task-1',
      });
      expect(rollbackCall?.[2]).toBe(letter.updatedAt);
      expect(rollbackCall?.[3]).toEqual({
        status: 'suggested',
        updatedAt: expectedUpdatedAt,
        generatedAt: letter.generatedAt,
      });
    },
  );
});
