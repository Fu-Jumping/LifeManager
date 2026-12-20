import { describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAIAssistantCandidateActions } from './hooks/useAIAssistantCandidateActions';
import { aiChatRepository } from '../../repositories/aiChatRepository';

vi.mock('../../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    patchMessage: vi.fn(async () => undefined),
    saveProposals: vi.fn(async () => undefined),
    saveExecution: vi.fn(async () => undefined),
  },
}));

vi.mock('../../services/aiActionExecutor', () => ({
  executeAIActionProposal: vi.fn(async ({ proposal }: { proposal: any }) => ({
    proposal,
    execution: {
      id: 'exec-1',
      proposalId: proposal.id,
      sessionId: proposal.sessionId,
      kind: 'task',
      status: 'succeeded',
      summary: 'ok',
      createdAt: '2026-04-01T00:00:00.000Z',
    },
  })),
}));

vi.mock('../../repositories/taskRepository', () => ({
  taskRepository: {
    readAll: vi.fn(async () => []),
  },
}));

describe('Round 3 R-03 — incognito skips aiChatRepository persistence on candidate confirmation', () => {
  it('does not call aiChatRepository.saveProposals or saveExecution when incognito is true', async () => {
    const parseResult = {
      input: '整理周报',
      parsed: {
        tasks: [{ title: '整理周报', dateMode: 'single', planDate: '2026-04-01' }],
        taskUpdates: [],
        habits: [],
        habitRecords: [],
        focusLogs: [],
        progressUpdates: [],
        sleepRecords: [],
        dietRecords: [],
        waterRecords: [],
        dailySummaryAppend: '',
        weeklyReviewDraft: '',
      },
    } as any;

    const { result } = renderHook(() =>
      useAIAssistantCandidateActions({
        settings: null,
        configured: true,
        providerPresetId: 'openai',
        normalizedBaseUrl: 'https://api.example.com/v1',
        normalizedModel: 'gpt-4o-mini',
        streamingEnabled: false,
        allowWellnessWrites: true,
        isDrawerSurface: false,
        interactionBusy: false,
        pendingActionKey: null,
        parseInFlightRef: { current: false },
        confirmedTaskFingerprintsRef: { current: new Set<string>() },
        parseResult,
        setParseResult: vi.fn(),
        candidateUiMeta: { taskIds: ['c1'], taskUpdateIds: [], habitIds: [], habitRecordIds: [], focusIds: [], progressIds: [], sleepIds: [], dietIds: [], waterIds: [] } as any,
        setCandidateUiMeta: vi.fn(),
        setInput: vi.fn(),
        setIsParsing: vi.fn(),
        setWriteFeedback: vi.fn(),
        showWriteSuccess: vi.fn(),
        beginConfirmAction: () => true,
        finishConfirmAction: vi.fn(),
        updateParsedPayload: vi.fn(),
        createUiId: (p) => `${p}-1`,
        createCandidateUiMeta: () => ({ taskIds: [], taskUpdateIds: [], habitIds: [], habitRecordIds: [], focusIds: [], progressIds: [], sleepIds: [], dietIds: [], waterIds: [] } as any),
        availableTasks: [],
        applyAvailableTasks: vi.fn(),
        applyAvailableHabits: vi.fn(),
        effectiveActiveDate: '2026-04-01',
        effectiveWeekRange: { start: '2026-03-30', end: '2026-04-05' },
        projectProgressWriteSource: 'manual',
        activeEntryContextSource: undefined,
        sourcePage: 'ai-assistant',
        chatSessionId: 's1',
        chatMessages: [],
        chatExecutions: [],
        chatHydrate: vi.fn(),
        setChatComposerText: vi.fn(),
        removePoolCandidatesByEntity: vi.fn(),
        setAutoActionHistory: vi.fn(),
        latestUndoableAction: null,
        setLatestUndoableAction: vi.fn(),
        saveCurrentWorkingDraftSnapshot: vi.fn(),
        incognito: true,
      }),
    );

    await act(async () => {
      await result.current.handleConfirmAllCandidates();
    });

    expect(aiChatRepository.saveProposals).not.toHaveBeenCalled();
    expect(aiChatRepository.saveExecution).not.toHaveBeenCalled();
    expect(aiChatRepository.patchMessage).not.toHaveBeenCalled();
  });
});
