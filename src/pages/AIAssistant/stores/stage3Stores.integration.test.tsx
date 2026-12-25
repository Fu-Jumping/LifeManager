import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import AIAssistantPage from '../index';
import {
  applyChatCollectionMutation,
  readFromChatCollections,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
  type ChatCollectionsSnapshot,
} from '../../../shared/ai/chatCollections';
import { readLocalAIAssistantDraft } from '../../../services/aiAssistantDraftStorage';
import { resetRawDbSnapshotForTests } from '../../../services/dbSnapshot';
import type {
  AgentPendingRunSummary,
  AgentResumeInput,
  AgentRunInput,
  AgentRunResult,
} from '../../../types/aiAgent';
import type { AIChatStreamEvent } from '../../../types/aiStream';

const { readSettingsSnapshotMock, readStatusMock } = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
}));

vi.mock('../../../services/settingsSnapshot', () => ({
  readSettingsSnapshot: readSettingsSnapshotMock,
}));

vi.mock('../../../services/aiSecretStore', () => ({
  AI_SECRET_STATUS_CHANGED_EVENT: 'lifemanager:ai-secret-status-changed',
  aiSecretStore: {
    readStatus: readStatusMock,
  },
}));

vi.mock('../../../services/aiModelDiscovery', () => ({
  aiModelDiscoveryService: {
    listModels: vi.fn(async () => ({ ok: true, models: [{ id: 'deepseek-chat' }], source: 'preset' })),
  },
}));

vi.mock('../../../commands/reflectionLetters', () => ({
  listActiveReflectionLetters: vi.fn(async () => []),
  updateReflectionLetterAction: vi.fn(async () => ({ changed: true })),
  getReflectionLetterByWeek: vi.fn(async () => undefined),
}));

const createEmptyDbSnapshot = (): ChatCollectionsSnapshot & Record<string, unknown> => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiMemoryCards: [],
  settings: { general: {}, interface: {}, ai: {} },
});

const renderPage = () =>
  render(
    <AntdApp>
      <AIAssistantPage surfaceMode="workbench" />
    </AntdApp>,
  );

describe('Stage 3 — 3-Store Unidirectional Architecture Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetRawDbSnapshotForTests();
    readSettingsSnapshotMock.mockResolvedValue({
      general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
      schedule: { dayStartHour: 0, startOfWeek: 1 },
      interface: {},
      diet: { dailyWaterGoal: 2000 },
      ai: {
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        enableStreaming: true,
        allowWellnessWrites: true,
      },
    });
    readStatusMock.mockResolvedValue({ hasKey: true, secretVersion: 1, available: true });
  });

  afterEach(() => {
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('streams live deltas during approval resume, enforces single chatBusy mutex, and cancels resume via aiCancelRun', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const subscribers = new Map<string, (event: AIChatStreamEvent) => void>();
    const pendingRunsStore: AgentPendingRunSummary[] = [];
    let releaseResume: (() => void) | null = null;
    const aiCancelRunMock = vi.fn(async () => true);

    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
      const pendingActions: AgentPendingRunSummary['pendingActions'] = [
        {
          toolCallId: 'tc-res-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：提交周报',
          summary: '创建任务「提交周报」',
          args: { title: '提交周报', planDate: '2026-12-24' },
          expectedVersions: [],
          idempotencyKey: 'idem-res-1',
        },
      ];
      pendingRunsStore.push({
        runId: input.runId!,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        status: 'awaiting_approval',
        pendingActions,
        expiresAt: '2026-12-25T08:00:00.000Z',
        createdAt: '2026-12-24T08:00:00.000Z',
        updatedAt: '2026-12-24T08:00:00.000Z',
      });
      return {
        ok: true,
        status: 'awaiting_approval',
        runId: input.runId!,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '请确认创建周报任务。',
        pendingActions,
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      };
    });

    const aiAgentResumeMock = vi.fn(async (input: AgentResumeInput): Promise<AgentRunResult> => {
      const emit = subscribers.get(input.runId);
      emit?.({
        runId: input.runId,
        kind: 'text-delta',
        payload: '恢复执行中的流式进度正文',
        at: '2026-12-24T08:01:00.000Z',
      });
      await new Promise<void>((resolve) => {
        releaseResume = resolve;
      });
      return {
        ok: true,
        status: 'completed',
        runId: input.runId,
        sessionId: 's',
        assistantMessageId: 'a',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '晚到完成正文不应覆盖取消态',
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      };
    });

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) => readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentRun: aiAgentRunMock,
      aiAgentResume: aiAgentResumeMock,
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'r', status: 'rejected' as const, message: 'ok' })),
      aiAgentListPending: vi.fn(async () => [...pendingRunsStore]),
      aiCancelRun: aiCancelRunMock,
      aiStreamSubscribe: vi.fn((runId: string, cb: (event: AIChatStreamEvent) => void) => {
        subscribers.set(runId, cb);
        return () => subscribers.delete(runId);
      }),
    } as unknown as Window['electronAPI'];

    renderPage();
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我新建提交周报任务' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    const approveBtn = (await screen.findAllByRole('button', { name: '确认执行' }))[0]!;
    await act(async () => {
      fireEvent.click(approveBtn);
    });

    // resume 期间实时渲染流式正文，并占用单一 chatBusy 互斥锁（底部显示停止按钮、无法并发发起新 run）
    expect(await screen.findByText('恢复执行中的流式进度正文')).toBeInTheDocument();
    const stopBtn = await screen.findByTestId('ai-chat-stop');
    expect(stopBtn).toBeInTheDocument();

    // 尝试在 resume 期间按回车发送：被单一 chatBusy 锁阻断，aiAgentRun 仍只被调用 1 次
    const liveTextbox = screen.getByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(liveTextbox, { target: { value: '审批期间不要插队' } });
      fireEvent.keyDown(liveTextbox, { key: 'Enter', code: 'Enter' });
    });
    expect(aiAgentRunMock).toHaveBeenCalledTimes(1);

    // 点击停止按钮取消 resume：通知 aiCancelRun，定格已流出的正文并解锁 chatBusy
    await act(async () => {
      fireEvent.click(stopBtn);
    });
    expect(aiCancelRunMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('已手动停止生成')).toBeInTheDocument();

    // 放行晚到 resume 返回：不得覆写已停止的正文
    await act(async () => {
      releaseResume?.();
    });
    expect(screen.queryByText('晚到完成正文不应覆盖取消态')).not.toBeInTheDocument();
    expect(screen.getByText('恢复执行中的流式进度正文')).toBeInTheDocument();
  });

  it('preserves clarify_required outcomes and original assistant metadata (createdAt) when approval resume returns clarification', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const pendingRunsStore: AgentPendingRunSummary[] = [];
    const originalCreatedAt = '2026-12-24T06:30:00.000Z';

    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
      const pendingActions: AgentPendingRunSummary['pendingActions'] = [
        {
          toolCallId: 'tc-clar-1',
          toolName: 'task.create',
          riskTier: 'tier_b',
          label: '新建待办：复习高数',
          summary: '创建任务「复习高数」',
          args: { title: '复习高数', planDate: '2026-12-24' },
          expectedVersions: [],
          idempotencyKey: 'idem-clar-1',
        },
      ];
      pendingRunsStore.push({
        runId: input.runId!,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        status: 'awaiting_approval',
        pendingActions,
        expiresAt: '2026-12-25T06:30:00.000Z',
        createdAt: originalCreatedAt,
        updatedAt: originalCreatedAt,
      });
      return {
        ok: true,
        status: 'awaiting_approval',
        runId: input.runId!,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '先确认任务再继续安排。',
        pendingActions,
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      };
    });

    const aiAgentResumeMock = vi.fn(async (input: AgentResumeInput): Promise<AgentRunResult> => {
      pendingRunsStore.length = 0;
      return {
        ok: true,
        status: 'clarify_required',
        runId: input.runId,
        sessionId: 's',
        assistantMessageId: 'a',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '任务已建好，请问还要顺便排入上午还是下午？',
        clarificationPrompt: {
          question: '希望排在什么时段？',
          options: ['上午 9 点', '下午 2 点'],
        },
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      };
    });

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) => readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentRun: aiAgentRunMock,
      aiAgentResume: aiAgentResumeMock,
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'r', status: 'rejected' as const, message: 'ok' })),
      aiAgentListPending: vi.fn(async () => [...pendingRunsStore]),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    renderPage();
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '安排复习高数' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    const initialAssistantCreatedAt = (
      dbSnapshot.aiChatMessages as Array<{ role: string; createdAt: string }>
    ).find((m) => m.role === 'assistant')?.createdAt;
    expect(initialAssistantCreatedAt).toBeTruthy();

    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });

    // clarify_required 未被丢弃：ClarificationDock 正常浮出
    const dock = await screen.findByTestId('ai-chat-clarification-dock');
    expect(within(dock).getByText('希望排在什么时段？')).toBeInTheDocument();
    expect(within(dock).getByRole('button', { name: '上午 9 点' })).toBeInTheDocument();

    // 原助手消息的 createdAt 未被 resume 覆写
    const patchedAssistantCreatedAt = (
      dbSnapshot.aiChatMessages as Array<{ role: string; createdAt: string }>
    ).find((m) => m.role === 'assistant')?.createdAt;
    expect(patchedAssistantCreatedAt).toBe(initialAssistantCreatedAt);
  });

  it('maintains a LIFO multi-write undo queue without overwriting earlier undo tokens', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const undoTokensCalled: string[] = [];

    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
      ok: true,
      status: 'completed',
      runId: input.runId!,
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已同时记录饮水与睡眠。',
      toolTrace: [
        {
          toolCallId: 'tc-multi-1',
          toolName: 'water.setAmount',
          step: 1,
          riskTier: 'tier_a',
          status: 'succeeded',
          argumentSummary: 'amount=400',
          resultSummary: '已记录饮水 400ml',
          undoToken: 'token-water-1',
          durationMs: 4,
        },
        {
          toolCallId: 'tc-multi-2',
          toolName: 'sleep.record',
          step: 1,
          riskTier: 'tier_a',
          status: 'succeeded',
          argumentSummary: 'duration=450',
          resultSummary: '已记录昨晚睡眠 7.5 小时',
          undoToken: 'token-sleep-2',
          durationMs: 5,
        },
      ],
      usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 10 },
      error: null,
    }));

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) => readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentRun: aiAgentRunMock,
      aiAgentListPending: vi.fn(async () => []),
      aiAgentUndo: vi.fn(async (input: { undoToken: string }) => {
        undoTokensCalled.push(input.undoToken);
        return { ok: true, message: '已撤销' };
      }),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    renderPage();
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '记录喝水 400ml 和昨晚睡了 7.5 小时' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    // 成果卡片展示在回复下方，包含本次自动记录的两项操作（饮水 + 睡眠）与「全部撤销」按钮
    const card = await screen.findByTestId('ai-completed-actions-card');
    expect(screen.queryByTestId('ai-quick-undo-banner')).not.toBeInTheDocument();
    expect(within(card).getByText('已记录饮水 400ml')).toBeInTheDocument();
    expect(within(card).getByText('已记录昨晚睡眠 7.5 小时')).toBeInTheDocument();

    // 撤销第 1 项（睡眠记录）：触发睡眠 token，卡片内该条变为「已撤销」，饮水记录仍保留撤销按钮
    await act(async () => {
      fireEvent.click(within(card).getByTestId('ai-completed-action-undo-agent-exec:tc-multi-2'));
    });
    expect(undoTokensCalled).toEqual(['token-sleep-2']);
    await waitFor(() => {
      expect(screen.getByTestId('ai-completed-action-undone-agent-exec:tc-multi-2')).toBeInTheDocument();
      expect(screen.getByTestId('ai-completed-action-undo-agent-exec:tc-multi-1')).toBeInTheDocument();
    });

    // 撤销第 2 项（饮水记录）：两条全部变为「已撤销」，整张卡片进入全部已撤销态
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-completed-action-undo-agent-exec:tc-multi-1'));
    });
    expect(undoTokensCalled).toEqual(['token-sleep-2', 'token-water-1']);
    await waitFor(() => {
      expect(screen.getByTestId('ai-completed-action-undone-agent-exec:tc-multi-1')).toBeInTheDocument();
      expect(screen.getByTestId('ai-completed-actions-card')).toHaveAttribute('data-all-undone', 'true');
    });
  });

  it('cleanly exits incognito by calling aiAgentReject on lingering incognito pending runs while preserving normal local draft intact', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const aiAgentRejectMock = vi.fn(async (input: { runId: string }) => ({
      ok: true,
      runId: input.runId,
      status: 'rejected' as const,
      message: 'ok',
    }));

    let capturedIncognitoRunId = '';
    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
      capturedIncognitoRunId = input.runId!;
      return {
        ok: true,
        status: 'awaiting_approval',
        runId: input.runId!,
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '无痕待审批动作',
        pendingActions: [
          {
            toolCallId: 'tc-incog-exit',
            toolName: 'task.create',
            riskTier: 'tier_b',
            label: '无痕待办',
            summary: '无痕草稿待办',
            args: { title: '无痕待办' },
            expectedVersions: [],
            idempotencyKey: 'idem-incog-exit',
          },
        ],
        toolTrace: [],
        usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      };
    });

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) => readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentRun: aiAgentRunMock,
      aiAgentReject: aiAgentRejectMock,
      aiAgentListPending: vi.fn(async () => []),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    } as unknown as Window['electronAPI'];

    renderPage();
    // 1. 正常模式写下未发送草稿并落盘
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '普通模式珍贵草稿' } });
      fireEvent.blur(textbox);
    });
    expect(readLocalAIAssistantDraft('source:ai-assistant')?.chatComposerText).toBe('普通模式珍贵草稿');

    // 2. 切入无痕模式并产生挂起的待审批单（用户未审批）
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-composer-incognito-toggle'));
    });
    const incogTextbox = screen.getByRole('textbox', { name: 'AI 输入' });
    expect(incogTextbox).toHaveValue('');
    await act(async () => {
      fireEvent.change(incogTextbox, { target: { value: '无痕模式临时任务' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('无痕待审批动作')).toBeInTheDocument();
    expect(capturedIncognitoRunId).toBeTruthy();

    // 3. 退出无痕模式：自动 reject 残留无痕待审批单，且正常模式草稿完整恢复！
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-composer-flag-incognito'));
    });

    await waitFor(() => {
      expect(aiAgentRejectMock).toHaveBeenCalledWith({ runId: capturedIncognitoRunId });
    });
    expect(screen.getByRole('textbox', { name: 'AI 输入' })).toHaveValue('普通模式珍贵草稿');
    expect(readLocalAIAssistantDraft('source:ai-assistant')?.chatComposerText).toBe('普通模式珍贵草稿');
  });
});
