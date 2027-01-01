import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIChatSession } from '../../../types/ai';
import type { UseAIChatSessionStoreOptions } from './useAIChatSessionStore';

const mocks = vi.hoisted(() => ({
  readActiveSessions: vi.fn(),
  readMessages: vi.fn(),
  readProposals: vi.fn(),
  readExecutions: vi.fn(),
  readAllExecutions: vi.fn(),
  saveSession: vi.fn(),
  listPendingAgentRuns: vi.fn(),
  listActiveReflectionLetters: vi.fn(),
}));

vi.mock('../../../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    readActiveSessions: mocks.readActiveSessions,
    readSessions: mocks.readActiveSessions,
    readMessages: mocks.readMessages,
    readProposals: mocks.readProposals,
    readExecutions: mocks.readExecutions,
    readAllExecutions: mocks.readAllExecutions,
    saveSession: mocks.saveSession,
    renameSession: vi.fn(async () => []),
    setSessionPinned: vi.fn(async () => []),
    archiveSession: vi.fn(async () => []),
    markContextCleared: vi.fn(async () => ({ sessions: [], messages: [] })),
    clearSessionMessages: vi.fn(async () => ({ messages: [], proposals: [], executions: [] })),
    appendMessage: vi.fn(async () => []),
    saveProposals: vi.fn(async () => []),
    saveExecution: vi.fn(async () => []),
    updateProposalStatus: vi.fn(async () => []),
    patchMessage: vi.fn(async () => []),
  },
}));

vi.mock('../../../services/aiAgentBridge', () => ({
  isAgentRuntimeAvailable: () => false,
  listPendingAgentRuns: mocks.listPendingAgentRuns,
  rejectAgentRun: vi.fn(async () => ({ ok: true })),
}));

vi.mock('../../../commands/reflectionLetters', () => ({
  listActiveReflectionLetters: mocks.listActiveReflectionLetters,
}));

import { useAIChatSessionStore } from './useAIChatSessionStore';

const makePersistedSession = (overrides: Partial<AIChatSession> = {}): AIChatSession => ({
  id: 'session-1',
  title: '测试会话',
  source: 'ai-assistant',
  topicKey: 'source:ai-assistant',
  activeDate: '2026-05-10',
  runtimeSettings: {
    mode: 'standard',
    providerPreset: 'openai',
    model: 'gpt-4o',
    modelSource: 'session-override',
    reasoningEffort: 'medium',
    replyLength: 'detailed',
    streaming: true,
  },
  toolState: {
    localRecords: true,
    webSearch: false,
    knowledgeBase: false,
    mcp: false,
  },
  createdAt: '2026-05-10T09:00:00.000Z',
  updatedAt: '2026-05-10T09:00:00.000Z',
  archivedAt: null,
  pinned: false,
  pinnedAt: null,
  ...overrides,
});

describe('Batch 2F AUD-069 & AUD-117: useAIChatSessionStore rollback & draft persistence failure feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    const initialSession = makePersistedSession();
    mocks.readActiveSessions.mockResolvedValue([initialSession]);
    mocks.readMessages.mockResolvedValue([]);
    mocks.readProposals.mockResolvedValue([]);
    mocks.readExecutions.mockResolvedValue([]);
    mocks.readAllExecutions.mockResolvedValue([]);
    mocks.listPendingAgentRuns.mockResolvedValue([]);
    mocks.listActiveReflectionLetters.mockResolvedValue([]);
    mocks.saveSession.mockResolvedValue([initialSession]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  const renderSessionStore = (onWriteFeedback = vi.fn()) => {
    const options: UseAIChatSessionStoreOptions = {
      ownerId: 'test-owner',
      settingsLoaded: true,
      surfaceMode: 'workbench',
      isSurfaceActive: true,
      entryContext: null,
      providerPreset: 'openai',
      normalizedModel: 'gpt-4o',
      streamingEnabled: true,
      defaultReplyLength: 'detailed',
      dayStartHour: 0,
      logicalToday: '2026-05-10',
      onWriteFeedback,
    };
    return {
      onWriteFeedback,
      ...renderHook(() => useAIChatSessionStore(options)),
    };
  };

  it('AUD-069: defers SET_ACTIVE_SESSION until saveSession resolves and rolls back all 4 settings with error feedback on failure', async () => {
    const onWriteFeedback = vi.fn();
    const { result } = renderSessionStore(onWriteFeedback);

    await waitFor(() => expect(result.current.activeSession?.id).toBe('session-1'));

    let resolvePendingSave: ((sessions: AIChatSession[]) => void) | null = null;
    mocks.saveSession.mockImplementationOnce(
      (nextSession: AIChatSession) =>
        new Promise<AIChatSession[]>((resolve) => {
          resolvePendingSave = () => resolve([nextSession]);
        }),
    );

    act(() => {
      result.current.handleChatModelChange('gpt-4.1');
    });

    // Optimistic UI chatModel updates, but activeSession must NOT switch before saveSession resolves.
    expect(result.current.activeChatModel).toBe('gpt-4.1');
    expect(result.current.activeSession?.runtimeSettings?.model).toBe('gpt-4o');

    await act(async () => {
      resolvePendingSave?.([]);
    });

    await waitFor(() => {
      expect(result.current.activeSession?.runtimeSettings?.model).toBe('gpt-4.1');
    });

    // Now test rejection rollback on all 4 setting handlers.
    mocks.saveSession.mockRejectedValue(new Error('SQLite save failed'));

    act(() => {
      result.current.handleChatModelChange('o3-mini');
    });
    await waitFor(() => expect(result.current.activeChatModel).toBe('gpt-4.1'));
    expect(onWriteFeedback).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', text: expect.any(String) }),
    );

    onWriteFeedback.mockClear();
    act(() => {
      result.current.handleChatReasoningEffortChange('high');
    });
    await waitFor(() => expect(result.current.chatReasoningEffort).toBe('medium'));
    expect(onWriteFeedback).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', text: expect.any(String) }),
    );

    onWriteFeedback.mockClear();
    act(() => {
      result.current.handleChatReplyLengthChange('concise');
    });
    await waitFor(() => expect(result.current.chatReplyLength).toBe('detailed'));
    expect(onWriteFeedback).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', text: expect.any(String) }),
    );

    onWriteFeedback.mockClear();
    act(() => {
      result.current.handleChatToolStateChange({
        localRecords: true,
        webSearch: true,
        knowledgeBase: false,
        mcp: false,
      });
    });
    await waitFor(() => {
      expect(result.current.chatToolState).toEqual({
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      });
    });
    expect(onWriteFeedback).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', text: expect.any(String) }),
    );
  });

  it('AUD-117: reports draft storage quota error once per failure transition when flushComposerDraft fails', async () => {
    const onWriteFeedback = vi.fn();
    const { result } = renderSessionStore(onWriteFeedback);
    await waitFor(() => expect(result.current.activeSession?.id).toBe('session-1'));

    const setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      });

    act(() => {
      result.current.setComposerText('重要草稿一');
      result.current.flushComposerDraft('重要草稿一');
    });

    const getErrorCalls = () =>
      onWriteFeedback.mock.calls.filter(([arg]) => arg?.type === 'error');

    expect(getErrorCalls()).toHaveLength(1);
    expect(onWriteFeedback).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text: expect.stringContaining('草稿'),
      }),
    );

    // Repeated failed flushes while still failing should not spam duplicate feedback.
    act(() => {
      result.current.flushComposerDraft('重要草稿二');
    });
    expect(getErrorCalls()).toHaveLength(1);

    // Once storage recovers and draft saves successfully, failure flag resets (clearing error via null).
    setItemSpy.mockRestore();
    act(() => {
      result.current.flushComposerDraft('重要草稿三');
    });

    // Subsequent failure triggers error feedback again.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    act(() => {
      result.current.flushComposerDraft('重要草稿四');
    });
    expect(getErrorCalls()).toHaveLength(2);
  });

  it('AUD-069 cross-setting race: failed model change does not leak model-A-failed into concurrent toolState save or clobber UI', async () => {
    const onWriteFeedback = vi.fn();
    const { result } = renderSessionStore(onWriteFeedback);
    await waitFor(() => expect(result.current.activeSession?.id).toBe('session-1'));

    let rejectModelA: ((err: Error) => void) | null = null;
    let resolveToolB: ((sessions: AIChatSession[]) => void) | null = null;
    const savedPayloads: AIChatSession[] = [];

    mocks.saveSession.mockImplementation((nextSession: AIChatSession) => {
      savedPayloads.push(nextSession);
      if (savedPayloads.length === 1) {
        return new Promise<AIChatSession[]>((_resolve, reject) => {
          rejectModelA = reject;
        });
      }
      return new Promise<AIChatSession[]>((resolve) => {
        resolveToolB = () => resolve([nextSession]);
      });
    });

    act(() => {
      result.current.handleChatModelChange('model-A-failed');
      result.current.handleChatToolStateChange({
        localRecords: true,
        webSearch: true,
        knowledgeBase: false,
        mcp: false,
      });
    });

    await waitFor(() => expect(savedPayloads).toHaveLength(1));
    await act(async () => {
      rejectModelA?.(new Error('model A save failed'));
    });

    await waitFor(() => expect(savedPayloads).toHaveLength(2));
    expect(savedPayloads[1]?.runtimeSettings?.model).toBe('gpt-4o');
    expect(savedPayloads[1]?.toolState?.webSearch).toBe(true);

    await act(async () => {
      resolveToolB?.([]);
    });

    await waitFor(() => expect(result.current.activeChatModel).toBe('gpt-4o'));
    expect(result.current.chatToolState.webSearch).toBe(true);
    expect(result.current.activeSession?.runtimeSettings?.model).toBe('gpt-4o');
  });

  it('AUD-069 double failure: sequential failed model changes roll back to committed gpt-4o rather than model-A-failed', async () => {
    const onWriteFeedback = vi.fn();
    const { result } = renderSessionStore(onWriteFeedback);
    await waitFor(() => expect(result.current.activeSession?.id).toBe('session-1'));

    let rejectA: ((err: Error) => void) | null = null;
    let rejectB: ((err: Error) => void) | null = null;
    let callCount = 0;

    mocks.saveSession.mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<AIChatSession[]>((_resolve, reject) => {
          rejectA = reject;
        });
      }
      return new Promise<AIChatSession[]>((_resolve, reject) => {
        rejectB = reject;
      });
    });

    act(() => {
      result.current.handleChatModelChange('model-A-failed');
      result.current.handleChatModelChange('model-B-failed');
    });

    await waitFor(() => expect(callCount).toBe(1));
    await act(async () => {
      rejectA?.(new Error('A failed'));
    });

    await waitFor(() => expect(callCount).toBe(2));
    await act(async () => {
      rejectB?.(new Error('B failed'));
    });

    await waitFor(() => expect(result.current.activeChatModel).toBe('gpt-4o'));
    expect(result.current.activeSession?.runtimeSettings?.model).toBe('gpt-4o');
    expect(onWriteFeedback).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', text: expect.any(String) }),
    );
  });

  it('STR-25: skips saveSession on blank transient session setting changes and updates latestRef synchronously', async () => {
    mocks.readActiveSessions.mockResolvedValue([]);
    mocks.readMessages.mockResolvedValue([]);
    mocks.readExecutions.mockResolvedValue([]);
    mocks.readAllExecutions.mockResolvedValue([]);
    mocks.saveSession.mockClear();

    const { result } = renderSessionStore(vi.fn());
    await waitFor(() => expect(result.current.messages).toHaveLength(0));
    mocks.saveSession.mockClear();

    act(() => {
      result.current.handleChatModelChange('deepseek-reasoner');
      result.current.handleChatToolStateChange({
        localRecords: true,
        webSearch: true,
        knowledgeBase: false,
        mcp: false,
      });
      const snap = result.current.getSnapshot();
      expect(snap.activeChatModel).toBe('deepseek-reasoner');
      expect(snap.state.chatToolState.webSearch).toBe(true);
    });

    expect(mocks.saveSession).not.toHaveBeenCalled();
  });
});
