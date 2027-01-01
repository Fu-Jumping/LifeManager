import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import AIAssistantPage from './index';
import { aiChatRepository } from '../../repositories/aiChatRepository';
import {
  applyChatCollectionMutation,
  readFromChatCollections,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
  type ChatCollectionsSnapshot,
} from '../../shared/ai/chatCollections';
import { resetRawDbSnapshotForTests } from '../../services/dbSnapshot';
import type { AIChatSession } from '../../types/ai';
import type { AgentPendingRunSummary, AgentRunInput, AgentRunResult } from '../../types/aiAgent';

const { readSettingsSnapshotMock, readStatusMock } = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
}));

vi.mock('../../services/settingsSnapshot', () => ({
  readSettingsSnapshot: readSettingsSnapshotMock,
}));

vi.mock('../../services/aiSecretStore', () => ({
  AI_SECRET_STATUS_CHANGED_EVENT: 'lifemanager:ai-secret-status-changed',
  aiSecretStore: {
    readStatus: readStatusMock,
  },
}));

vi.mock('../../services/aiModelDiscovery', () => ({
  aiModelDiscoveryService: {
    listModels: vi.fn(async () => ({ ok: true, models: [{ id: 'deepseek-chat' }], source: 'preset' })),
  },
}));

vi.mock('../../commands/reflectionLetters', () => ({
  listActiveReflectionLetters: vi.fn(async () => []),
}));

describe('Round 3 R-03 — incognito skips aiChatRepository persistence on agent turns and approval', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    readSettingsSnapshotMock.mockResolvedValue({
      general: { username: 'User', theme: 'sunset' },
      schedule: { dayStartHour: 0, startOfWeek: 1 },
      ai: {
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        enableStreaming: false,
        allowWellnessWrites: true,
      },
    });
    readStatusMock.mockResolvedValue({ hasKey: true, secretVersion: 1, available: true });
  });

  it('passes incognito=true with empty history and skips aiChatRepository writes on agent run and resume', async () => {
    const saveSessionSpy = vi.spyOn(aiChatRepository, 'saveSession').mockResolvedValue([]);
    const appendMessageSpy = vi.spyOn(aiChatRepository, 'appendMessage').mockResolvedValue([]);
    const saveExecutionSpy = vi.spyOn(aiChatRepository, 'saveExecution').mockResolvedValue([]);
    const patchMessageSpy = vi.spyOn(aiChatRepository, 'patchMessage').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readActiveSessions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readMessages').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readExecutions').mockResolvedValue([]);
    vi.spyOn(aiChatRepository, 'readAllExecutions').mockResolvedValue([]);

    const pendingActions: AgentPendingRunSummary['pendingActions'] = [
      {
        toolCallId: 'tc-incog-1',
        toolName: 'task.create',
        riskTier: 'tier_b',
        label: '新建待办：整理周报',
        summary: '创建任务「整理周报」',
        args: { title: '整理周报', planDate: '2026-04-01' },
        expectedVersions: [],
        idempotencyKey: 'idem-incog-1',
      },
    ];
    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
      ok: true,
      status: 'awaiting_approval',
      runId: input.runId ?? 'run-incog-1',
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已准备好待办草稿。',
      toolTrace: [],
      pendingActions,
      usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 12 },
      error: null,
    }));
    const aiAgentResumeMock = vi.fn(async (): Promise<AgentRunResult> => ({
      ok: true,
      status: 'completed',
      runId: 'run-incog-1',
      sessionId: 's-incog',
      assistantMessageId: 'msg-incog-1',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已在无痕会话中完成写入。',
      toolTrace: [
        {
          toolCallId: 'tc-incog-1',
          toolName: 'task.create',
          step: 1,
          riskTier: 'tier_b',
          status: 'succeeded',
          argumentSummary: '整理周报',
          resultSummary: '已创建任务「整理周报」',
          undoToken: 'undo-incog-1',
          durationMs: 10,
        },
      ],
      usageSummary: { promptTokens: 8, completionTokens: 8, cachedInputTokens: 0, steps: 1, durationMs: 10 },
      error: null,
    }));

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => ({ settings: {} })),
      dbUpdate: vi.fn(async () => ({ settings: {} })),
      aiAgentRun: aiAgentRunMock,
      aiAgentResume: aiAgentResumeMock,
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'r', status: 'rejected' as const, message: 'ok' })),
      aiAgentListPending: vi.fn(async () => []),
      aiAgentUndo: vi.fn(async () => ({ ok: true, message: '已撤销' })),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('ai-composer-tools-trigger'));
    fireEvent.click(screen.getByTestId('ai-composer-incognito-toggle'));

    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我新建整理周报任务' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledWith(
        expect.objectContaining({
          incognito: true,
          history: [],
        }),
      );
    });
    expect(await screen.findByText('已准备好待办草稿。')).toBeInTheDocument();

    const confirmButtons = await screen.findAllByRole('button', { name: '确认执行' });
    await act(async () => {
      fireEvent.click(confirmButtons[0]!);
    });
    expect(await screen.findByText('已在无痕会话中完成写入。')).toBeInTheDocument();

    expect(saveSessionSpy).not.toHaveBeenCalled();
    expect(appendMessageSpy).not.toHaveBeenCalled();
    expect(saveExecutionSpy).not.toHaveBeenCalled();
    expect(patchMessageSpy).not.toHaveBeenCalled();
  });

  it('AIFE-3: isolates incognito from persisted sidebar mutations, keeps new conversation ephemeral, and cleanly exits incognito with scoped pending hydration when selecting a real session', async () => {
    resetRawDbSnapshotForTests();
    const persistedSession1: AIChatSession = {
      id: 'session-real-1',
      title: '持久化历史会话一',
      source: 'ai-assistant',
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T09:00:00.000Z',
      archivedAt: null,
    };
    const persistedSession2: AIChatSession = {
      id: 'session-real-2',
      title: '持久化历史会话二',
      source: 'ai-assistant',
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-24',
      createdAt: '2026-12-24T07:00:00.000Z',
      updatedAt: '2026-12-24T08:00:00.000Z',
      archivedAt: null,
    };
    const dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown> = {
      aiChatSessions: [persistedSession1, persistedSession2],
      aiChatMessages: [
        {
          id: 'msg-real-1',
          sessionId: persistedSession1.id,
          role: 'assistant',
          createdAt: '2026-12-24T09:00:00.000Z',
          text: '会话一的持久化历史回复',
          blocks: [{ kind: 'text', text: '会话一的持久化历史回复' }],
          status: 'complete',
        },
        {
          id: 'msg-real-2',
          sessionId: persistedSession2.id,
          role: 'assistant',
          createdAt: '2026-12-24T08:00:00.000Z',
          text: '会话二的持久化历史回复',
          blocks: [{ kind: 'text', text: '会话二的持久化历史回复' }],
          status: 'complete',
        },
      ],
      aiActionProposals: [],
      aiActionExecutions: [],
      settings: {},
    };

    const persistedPendingForS2: AgentPendingRunSummary = {
      runId: 'run-real-s2-pending',
      sessionId: persistedSession2.id,
      assistantMessageId: 'msg-real-2',
      status: 'awaiting_approval',
      expiresAt: '2027-12-25T08:00:00.000Z',
      createdAt: '2026-12-24T08:00:00.000Z',
      updatedAt: '2026-12-24T08:00:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-real-s2',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '会话二真实待审批',
          summary: '会话二真实待审批',
          args: { title: '真实任务' },
          expectedVersions: [],
          idempotencyKey: 'idem-real-s2',
        },
      ],
    };
    const leakedIncognitoPending: AgentPendingRunSummary = {
      runId: 'run-leaked-incognito',
      sessionId: 'incognito:leaked-999',
      assistantMessageId: 'msg-real-2',
      status: 'awaiting_approval',
      expiresAt: '2026-12-25T08:00:00.000Z',
      createdAt: '2026-12-24T09:10:00.000Z',
      updatedAt: '2026-12-24T09:10:00.000Z',
      pendingActions: [
        {
          toolCallId: 'tc-leaked',
          toolName: 'task.softDelete',
          riskTier: 'tier_b',
          label: '不应泄漏的无痕审批',
          summary: '敏感无痕审批',
          args: { taskId: 'secret-1' },
          expectedVersions: [],
          idempotencyKey: 'idem-leaked',
        },
      ],
    };

    const aiAgentRejectMock = vi.fn(async (input: { runId: string }) => ({
      ok: true,
      runId: input.runId,
      status: 'rejected' as const,
      message: 'ok',
    }));
    let runCounter = 0;
    const capturedRuns: Array<{
      runId: string;
      sessionId: string;
      incognito?: boolean;
      supersedePendingApprovals?: boolean;
    }> = [];
    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
      runCounter += 1;
      const runId = input.runId ?? `run-aife3-${runCounter}`;
      capturedRuns.push({
        runId,
        sessionId: input.sessionId,
        incognito: input.incognito,
        ...(input.supersedePendingApprovals !== undefined
          ? { supersedePendingApprovals: input.supersedePendingApprovals }
          : {}),
      });
      if (input.incognito) {
        return {
          ok: true,
          status: 'awaiting_approval',
          runId,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: `无痕待确认回复 #${runCounter}`,
          toolTrace: [],
          pendingActions: [
            {
              toolCallId: `tc-incog-${runCounter}`,
              toolName: 'task.create',
              riskTier: 'tier_b',
              label: `无痕审批项 #${runCounter}`,
              summary: `无痕审批项 #${runCounter}`,
              args: { title: `无痕任务 ${runCounter}` },
              expectedVersions: [],
              idempotencyKey: `idem-incog-${runCounter}`,
            },
          ],
          usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
          error: null,
        };
      }
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '常规模式回复',
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      };
    });

    const dbChatMutateMock = vi.fn(async (mutation: ChatCollectionMutation) => {
      const applied = applyChatCollectionMutation(dbSnapshot, mutation);
      Object.assign(dbSnapshot, applied.collections);
      return { changedKeys: applied.changedKeys, collections: applied.collections };
    });

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: dbChatMutateMock,
      aiAgentRun: aiAgentRunMock,
      aiAgentResume: vi.fn(async () => ({ ok: true, status: 'completed' as const })),
      aiAgentReject: aiAgentRejectMock,
      // 刻意同时返回正常与无痕审批单，验证前端 useAgentApprovalAndUndo 严格按作用域过滤
      aiAgentListPending: vi.fn(async (sessionId?: string) => (
        sessionId === persistedSession2.id
          ? [persistedPendingForS2, leakedIncognitoPending]
          : []
      )),
      aiAgentUndo: vi.fn(async () => ({ ok: true, message: '已撤销' })),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    render(
      <AntdApp>
        <AIAssistantPage surfaceMode="workbench" />
      </AntdApp>,
    );

    expect(await screen.findByText('会话一的持久化历史回复')).toBeInTheDocument();

    // 1. 进入无痕模式：侧栏隐藏持久化会话的重命名/置顶/删除按钮
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-composer-incognito-toggle'));
    });
    expect(screen.getByTestId('ai-chat-info-incognito')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-chat-sidebar-rename')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-chat-sidebar-pin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-chat-sidebar-delete')).not.toBeInTheDocument();

    // 2. 在无痕模式下发消息产生无痕待审批单
    const textbox = screen.getByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '第一条无痕敏感消息' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('无痕待确认回复 #1')).toBeInTheDocument();
    expect(capturedRuns[0]?.sessionId).toMatch(/^incognito:/);
    expect(capturedRuns[0]?.incognito).toBe(true);
    const firstIncognitoRunId = capturedRuns[0]!.runId;
    const firstIncognitoSessionId = capturedRuns[0]!.sessionId;

    // 3. 在无痕模式下点「新对话」：自动 reject 旧无痕待审批、保持无痕态、分配全新 incognito:* ID、不落盘
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-chat-sidebar-new'));
    });
    expect(aiAgentRejectMock).toHaveBeenCalledWith({ runId: firstIncognitoRunId });
    expect(screen.getByTestId('ai-chat-info-incognito')).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByRole('textbox', { name: 'AI 输入' }), {
        target: { value: '第二条无痕敏感消息' },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('无痕待确认回复 #2')).toBeInTheDocument();
    expect(capturedRuns[1]?.sessionId).toMatch(/^incognito:/);
    expect(capturedRuns[1]?.sessionId).not.toBe(firstIncognitoSessionId);
    expect(capturedRuns[1]?.incognito).toBe(true);
    expect(dbChatMutateMock).not.toHaveBeenCalled();
    const secondIncognitoRunId = capturedRuns[1]!.runId;

    // 4. 在无痕模式下点击左侧历史持久化会话二：
    //    必须清理无痕待审批、显式退出无痕态、恢复会话二真实历史，且仅水合会话二常规待审批（过滤无痕审批单）
    const sidebarItems = screen.getAllByTestId('ai-chat-sidebar-item');
    const session2Btn = sidebarItems.find((item) => item.dataset.sessionId === persistedSession2.id);
    expect(session2Btn).toBeDefined();
    await act(async () => {
      fireEvent.click(session2Btn!);
    });

    await waitFor(() => {
      expect(screen.queryByTestId('ai-chat-info-incognito')).not.toBeInTheDocument();
      expect(screen.getByText('会话二的持久化历史回复')).toBeInTheDocument();
    });
    expect(aiAgentRejectMock).toHaveBeenCalledWith({ runId: secondIncognitoRunId });
    expect(await screen.findByText('会话二真实待审批')).toBeInTheDocument();
    expect(screen.queryByText('不应泄漏的无痕审批')).not.toBeInTheDocument();

    // 5. 切回会话二后发消息属于常规持久化模式（不再携带 incognito: true）；
    //    因会话二仍有挂起待审批卡，先经 STR-21 二选一确认放弃旧待确认并发送新问题。
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox', { name: 'AI 输入' }), {
        target: { value: '常规模式下继续会话二' },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    const supersedeBtn = await screen.findByTestId('ai-pending-approval-supersede-btn');
    await act(async () => {
      fireEvent.click(supersedeBtn);
    });
    expect(await screen.findByText('常规模式回复')).toBeInTheDocument();
    expect(capturedRuns[2]).toMatchObject({
      sessionId: persistedSession2.id,
      incognito: undefined,
      supersedePendingApprovals: true,
    });
    expect(dbSnapshot.aiChatMessages.some((m) => m.sessionId.startsWith('incognito:'))).toBe(false);
  });
});
