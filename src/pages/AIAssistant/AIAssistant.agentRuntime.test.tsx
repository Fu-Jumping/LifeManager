import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import AIAssistantPage from './index';
import {
  applyChatCollectionMutation,
  readFromChatCollections,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
  type ChatCollectionsSnapshot,
} from '../../shared/ai/chatCollections';
import type {
  AgentPendingRunSummary,
  AgentRunInput,
  AgentRunResult,
  AgentUndoInput,
} from '../../types/aiAgent';
import type { AgentMemoryCenterSnapshot } from '../../types/aiMemory';
import type { AIChatStreamEvent } from '../../types/aiStream';

const {
  readSettingsSnapshotMock,
  readStatusMock,
  aiModelDiscoveryListModelsMock,
  cancelRunMock,
} = vi.hoisted(() => ({
  readSettingsSnapshotMock: vi.fn(),
  readStatusMock: vi.fn(),
  aiModelDiscoveryListModelsMock: vi.fn(),
  cancelRunMock: vi.fn(async () => true),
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
    listModels: (...args: unknown[]) => aiModelDiscoveryListModelsMock(...args),
  },
}));

vi.mock('../../services/aiClient', () => ({
  aiClientService: {
    cancelRun: cancelRunMock,
  },
}));

const renderAgentPage = () =>
  render(
    <AntdApp>
      <AIAssistantPage surfaceMode="workbench" />
    </AntdApp>,
  );

describe('AIAssistantPage — Phase E Agent Runtime Integration', () => {
  let memorySnapshotState: AgentMemoryCenterSnapshot;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();

    readSettingsSnapshotMock.mockResolvedValue({
      general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
      interface: {},
      ai: {
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        enableStreaming: true,
        allowWellnessWrites: true,
      },
    });
    readStatusMock.mockResolvedValue({
      hasKey: true,
      secretVersion: 1,
      available: true,
    });
    aiModelDiscoveryListModelsMock.mockResolvedValue({
      ok: true,
      models: [{ id: 'deepseek-chat' }],
      source: 'preset',
    });

    memorySnapshotState = {
      generatedAt: '2026-12-11T10:00:00.000Z',
      profileFields: [
        {
          fieldKey: 'wake_schedule',
          category: 'routine',
          label: '起床时间',
          valueText: '07:00',
          authority: 'user_locked',
          confidence: 1,
          evidenceCount: 3,
          evidenceRefs: [],
          privacyLevel: 'standard',
          updatedBy: 'user',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z',
        },
      ],
      pendingProposals: [
        {
          id: 'prop-1',
          fieldKey: 'study_peak',
          currentValue: '晚间自习',
          proposedValue: '上午 9:00-11:00 高效学习',
          rationale: '近三天日记均记录上午专注效率最高',
          evidenceRefs: [{ sourceType: 'journal', sourceId: '2026-12-10', date: '2026-12-10' }],
          confidence: 0.88,
          status: 'pending',
          cooldownUntil: null,
          createdAt: '2026-12-11T09:00:00.000Z',
          resolvedAt: null,
        },
      ],
      memories: [
        {
          id: 'mem-1',
          memoryType: 'semantic',
          domain: 'study',
          title: '高数错题习惯',
          content: '每周日复盘高数错题',
          segmentedText: '每 周日 复盘 高数 错题',
          tags: ['高数'],
          validFrom: '2026-12-08T00:00:00.000Z',
          validTo: null,
          createdAt: '2026-12-08T00:00:00.000Z',
          invalidAt: null,
          supersededBy: null,
          status: 'active',
          importance: 8,
          confidence: 0.9,
          evidenceCount: 3,
          lastAccessedAt: null,
          lastConfirmedAt: '2026-12-08T00:00:00.000Z',
          pinned: true,
          authority: 'user_explicit',
          privacyLevel: 'standard',
          provenance: [],
        },
      ],
      softCommitments: [
        {
          memoryId: 'commit-1',
          title: '每晚十一点放下手机',
          content: '睡前半小时不刷手机',
          statusLabel: 'active',
          followUpHint: '如果今晚方便的话可以试试早点休息',
          validFrom: '2026-12-09T00:00:00.000Z',
          validTo: null,
          tags: ['soft_commitment'],
        },
      ],
    };
  });

  it('streams through Agent IPC, renders Tier B approval, handles OCC conflict, incognito, memory proposal, and save-to-note', async () => {
    const subscribers = new Map<string, (event: AIChatStreamEvent) => void>();
    let dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown> = {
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
    };

    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
      const emit = subscribers.get(input.runId ?? '');
      if (input.input.includes('存成一篇本地笔记')) {
        return {
          ok: true,
          status: 'completed',
          runId: input.runId!,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '已为你准备好笔记保存草稿。',
          toolTrace: [],
          usageSummary: { promptTokens: 10, completionTokens: 8, cachedInputTokens: 0, steps: 1, durationMs: 5 },
          error: null,
        };
      }

      if (input.incognito) {
        return {
          ok: true,
          status: 'completed',
          runId: input.runId!,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'fast_path',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '无痕模式下未读取任何历史记忆。',
          toolTrace: [],
          usageSummary: { promptTokens: 5, completionTokens: 6, cachedInputTokens: 0, steps: 1, durationMs: 4 },
          error: null,
        };
      }

      emit?.({
        runId: input.runId!,
        kind: 'skill-loaded',
        payload: JSON.stringify({ name: 'planning-and-study' }),
        at: '2026-12-11T10:01:00.000Z',
      });
      emit?.({
        runId: input.runId!,
        kind: 'ui-state-snapshot',
        payload: JSON.stringify({
          revision: 1,
          updatedAt: '2026-12-11T10:01:00.000Z',
          dirtyByUser: false,
          artifact: {
            id: 'note-1',
            kind: 'note-draft',
            title: '高数复盘草稿',
            content: '微积分第二章整理',
          },
        }),
        at: '2026-12-11T10:01:00.000Z',
      });
      emit?.({
        runId: input.runId!,
        kind: 'text-delta',
        payload: '已生成高数顺延计划，确认后立即保存。',
        at: '2026-12-11T10:01:01.000Z',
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
        replyText: '已生成高数顺延计划，确认后立即保存。',
        toolTrace: [
          {
            toolCallId: 'call-forget-1',
            toolName: 'memory.forget',
            step: 1,
            riskTier: 'tier_b',
            status: 'awaiting_approval',
            argumentSummary: 'memoryId=mem-1',
            durationMs: 2,
          },
        ],
        pendingActions: [
          {
            toolCallId: 'call-forget-1',
            toolName: 'memory.forget',
            riskTier: 'tier_b',
            label: '彻底遗忘一条长期记忆',
            summary: '删除 mem-1（高数错题习惯）',
            args: { memoryId: 'mem-1', reason: '用户测试审批' },
            expectedVersions: [],
            idempotencyKey: 'idem-forget-1',
          },
        ],
        usageSummary: { promptTokens: 20, completionTokens: 15, cachedInputTokens: 0, steps: 1, durationMs: 12 },
        error: null,
      };
    });

    let resumeAttempts = 0;
    const pendingRunsStore: AgentPendingRunSummary[] = [];
    const aiAgentResumeMock = vi.fn(async (input: { runId: string }): Promise<AgentRunResult> => {
      resumeAttempts += 1;
      const pausedEntry = pendingRunsStore.find((item) => item.runId === input.runId);
      const assistantMessageId = pausedEntry?.assistantMessageId || 'msg';
      if (resumeAttempts === 1) {
        return {
          ok: false,
          status: 'error',
          runId: input.runId,
          sessionId: pausedEntry?.sessionId || 'sess',
          assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '',
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 1 },
          error: {
            code: 'version_conflict',
            message: '检测到本地记录已变更，请刷新状态后确认',
            retryable: true,
          },
        };
      }
      pendingRunsStore.length = 0;
      return {
        ok: true,
        status: 'completed',
        runId: input.runId,
        sessionId: pausedEntry?.sessionId || 'sess',
        assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已根据确认完成记忆删除操作。',
        toolTrace: [],
        usageSummary: { promptTokens: 10, completionTokens: 8, cachedInputTokens: 0, steps: 1, durationMs: 5 },
        error: null,
      };
    });

    const aiMemoryGetSnapshotMock = vi.fn(async () => memorySnapshotState);
    const aiProfileResolveProposalMock = vi.fn(async () => {
      memorySnapshotState = {
        ...memorySnapshotState,
        pendingProposals: [],
      };
      return { ok: true, proposal: null, field: null };
    });

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        dbSnapshot = { ...dbSnapshot, [key]: value };
        return dbSnapshot;
      }),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        dbSnapshot = {
          ...dbSnapshot,
          ...applied.collections,
        };
        return {
          changedKeys: applied.changedKeys,
          collections: applied.collections,
        };
      }),
      aiAgentRun: vi.fn(async (input: AgentRunInput) => {
        const res = await aiAgentRunMock(input);
        if (res.status === 'awaiting_approval' && res.pendingActions) {
          pendingRunsStore.push({
            runId: res.runId,
            sessionId: res.sessionId,
            assistantMessageId: res.assistantMessageId,
            status: 'awaiting_approval',
            pendingActions: res.pendingActions,
            expiresAt: '2099-01-01T00:00:00.000Z',
            createdAt: '2026-12-11T10:01:00.000Z',
            updatedAt: '2026-12-11T10:01:00.000Z',
          });
        }
        return res;
      }),
      aiAgentResume: aiAgentResumeMock,
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'r', status: 'rejected' as const, message: 'ok' })),
      aiAgentRefreshPending: vi.fn(async ({ runId }: { runId: string }) => {
        const current = pendingRunsStore.find((item) => item.runId === runId);
        if (!current) {
          return { ok: false, runId, status: 'not_found' as const, message: '未找到待确认操作' };
        }
        const refreshed = {
          ...current,
          updatedAt: '2026-12-11T10:02:00.000Z',
        };
        const index = pendingRunsStore.findIndex((item) => item.runId === runId);
        if (index >= 0) {
          pendingRunsStore[index] = refreshed;
        }
        return {
          ok: true,
          runId,
          status: 'refreshed' as const,
          message: '已刷新最新版本',
          pendingRun: refreshed,
        };
      }),
      aiAgentListPending: vi.fn(async () => [...pendingRunsStore]),
      aiAgentUndo: vi.fn(async () => ({ ok: true, message: '已撤销' })),
      aiStreamSubscribe: vi.fn((runId: string, cb: (evt: AIChatStreamEvent) => void) => {
        subscribers.set(runId, cb);
        return () => subscribers.delete(runId);
      }),
      aiMemoryGetSnapshot: aiMemoryGetSnapshotMock,
      aiProfileUpsert: vi.fn(async () => ({ ok: true })),
      aiProfileSetLock: vi.fn(async () => ({ ok: true })),
      aiProfileResolveProposal: aiProfileResolveProposalMock,
      aiMemoryUpdate: vi.fn(async () => ({ ok: true })),
      aiMemoryForget: vi.fn(async () => ({ ok: true, forgotten: true })),
      aiMemoryConsolidate: vi.fn(async () => ({
        scannedJournals: 0,
        scannedReviews: 0,
        extractedFacts: 0,
        promotedSemantic: 0,
        proposedProfileUpdates: 0,
        archivedByDecay: 0,
        skippedExcluded: 0,
        ranAt: '2026-12-11T10:00:00.000Z',
      })),
    } as unknown as Window['electronAPI'];

    renderAgentPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我安排高数并清理记忆' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('已生成高数顺延计划，确认后立即保存。')).toBeInTheDocument();

    // 流内及工作台均出现待审批卡片；首次确认触发 OCC 冲突，点刷新并二次确认成功
    const confirmButtons = await screen.findAllByRole('button', { name: /确认执行/ });
    await act(async () => {
      fireEvent.click(confirmButtons[0]!);
    });
    expect((await screen.findAllByText(/检测到本地记录已变更/)).length).toBeGreaterThanOrEqual(1);

    const refreshButtons = await screen.findAllByRole('button', { name: /刷新最新数据/ });
    await act(async () => {
      fireEvent.click(refreshButtons[0]!);
    });
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: /确认执行/ }))[0]!);
    });
    await waitFor(() => {
      expect(aiAgentResumeMock).toHaveBeenCalledTimes(2);
    });

    // 恢复完成后展示最终结果，点击「存入笔记」先弹出二选一确认，选择「请 AI 整理后存入」再发起对话
    expect(await screen.findByText('已根据确认完成记忆删除操作。')).toBeInTheDocument();
    const saveToNoteButtons = await screen.findAllByTestId('ai-msg-save-to-note');
    await act(async () => {
      fireEvent.click(saveToNoteButtons[0]!);
    });
    expect(await screen.findByTestId('ai-save-to-note-modal')).toBeInTheDocument();
    expect(aiAgentRunMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-save-to-note-ai'));
    });
    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(2);
    });
    expect(aiAgentRunMock.mock.calls[1]?.[0]?.input).toContain('存成一篇本地笔记');
    expect(aiAgentRunMock.mock.calls[1]?.[0]?.input).not.toContain('Markdown');
    expect(await screen.findByText('已为你准备好笔记保存草稿。')).toBeInTheDocument();

    // 打开独立「记忆与画像」弹窗审批待审画像提案，再关闭弹窗继续测试输入框
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-topbar-memory-btn'));
    });
    const memoryModal = await screen.findByTestId('ai-memory-center-modal');
    expect(await within(memoryModal).findByText('上午 9:00-11:00 高效学习')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(memoryModal).getByRole('button', { name: /^采纳$/ }));
    });
    await waitFor(() => {
      expect(aiProfileResolveProposalMock).toHaveBeenCalledWith(
        expect.objectContaining({ proposalId: 'prop-1', decision: 'accepted' }),
      );
    });
    await act(async () => {
      fireEvent.click(within(memoryModal).getByRole('button', { name: '关闭弹窗' }));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-memory-center-modal')).toBeNull();
    });

    // 开启无痕模式，发送消息必带 incognito: true 且历史清空（STR-29 切入无痕重置到欢迎页，工具菜单随新 Composer 挂载重查）
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    const incognitoToggle = screen.getByTestId('ai-composer-incognito-toggle');
    expect(incognitoToggle).toHaveAttribute('aria-pressed', 'false');
    await act(async () => {
      fireEvent.click(incognitoToggle);
    });
    expect(screen.getByTestId('ai-composer-flag-incognito')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByTestId('ai-composer-incognito-toggle')).toHaveAttribute('aria-pressed', 'true');

    const liveTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(liveTextbox, { target: { value: '无痕测试一下' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(3);
    });
    expect(aiAgentRunMock.mock.calls[2]?.[0]?.incognito).toBe(true);
    expect(aiAgentRunMock.mock.calls[2]?.[0]?.history).toEqual([]);
    expect(await screen.findByText('无痕模式下未读取任何历史记忆。')).toBeInTheDocument();
  });

  it('syncs configured model after delayed settings load when no session exists yet (ISS-010)', async () => {
    let resolveSettings: ((value: unknown) => void) | null = null;
    readSettingsSnapshotMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveSettings = resolve;
      }),
    );

    const dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown> = {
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
    };

    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
      ok: true,
      status: 'completed',
      runId: input.runId ?? 'run-iss010',
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      route: 'fast_path',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '模型同步正常。',
      toolTrace: [],
      usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
      error: null,
    }));

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (request: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, request)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return {
          ok: true,
          changedKeys: applied.changedKeys,
          collections: applied.collections,
        };
      }),
      aiAgentRun: aiAgentRunMock,
      aiAgentResume: vi.fn(async () => ({ ok: true })),
      aiAgentReject: vi.fn(async () => ({ ok: true })),
      aiAgentListPending: vi.fn(async () => []),
      aiAgentUndo: vi.fn(async () => ({ ok: true, message: 'ok' })),
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
      aiProfileUpsert: vi.fn(async () => ({ ok: true })),
      aiProfileSetLock: vi.fn(async () => ({ ok: true })),
      aiProfileResolveProposal: vi.fn(async () => ({ ok: true })),
      aiMemoryUpdate: vi.fn(async () => ({ ok: true })),
      aiMemoryForget: vi.fn(async () => ({ ok: true, forgotten: true })),
      aiMemoryConsolidate: vi.fn(async () => ({
        scannedJournals: 0,
        scannedReviews: 0,
        extractedFacts: 0,
        promotedSemantic: 0,
        proposedProfileUpdates: 0,
        archivedByDecay: 0,
        skippedExcluded: 0,
        ranAt: '2026-12-11T10:00:00.000Z',
      })),
    };

    renderAgentPage();

    // 在配置尚未返回前，让会话生命周期先完成一轮空库水合
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    await act(async () => {
      resolveSettings?.({
        general: { theme: 'paper', weekStartsOn: 'monday', defaultPage: 'daily-summary' },
        interface: {},
        ai: {
          providerPreset: 'siliconflow',
          baseUrl: 'https://api.siliconflow.cn/v1',
          model: 'deepseek-ai/DeepSeek-V4.1-Flash',
          enableStreaming: false,
          allowWellnessWrites: true,
        },
      });
    });

    expect(await screen.findByText(/deepseek-ai\/DeepSeek-V4\.1-Flash/)).toBeInTheDocument();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '确认当前模型' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(1);
    });
    expect(aiAgentRunMock.mock.calls[0]?.[0]?.model).toBe('deepseek-ai/DeepSeek-V4.1-Flash');
  });

  it('wires Tier A undoToken into top undo banner and Inspector History tab (ISS-012)', async () => {
    const undoToken = JSON.stringify({
      version: 1,
      toolName: 'water.setAmount',
      entityType: 'waterRecord',
      entityId: '2026-12-11',
      action: 'update',
      previousRecord: { id: 'w-1', date: '2026-12-11', amount: 500, createdAt: '2026-12-11T08:00:00.000Z', updatedAt: '2026-12-11T08:00:00.000Z' },
    });

    const dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown> = {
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
    };

    const aiAgentUndoMock = vi.fn(async (_input: AgentUndoInput) => ({
      ok: true,
      message: '已恢复今日饮水记录至 500ml',
    }));

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (request: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, request)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return {
          ok: true,
          changedKeys: applied.changedKeys,
          collections: applied.collections,
        };
      }),
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
        ok: true,
        status: 'completed',
        runId: input.runId ?? 'run-iss012',
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已将今日饮水更新为 850ml。',
        toolTrace: [
          {
            toolCallId: 'call-water-tier-a',
            toolName: 'water.setAmount',
            step: 1,
            riskTier: 'tier_a',
            status: 'succeeded',
            argumentSummary: 'date=2026-12-11, amount=850',
            resultSummary: '已将今日饮水量记录为 850ml',
            undoToken,
            durationMs: 4,
          },
        ],
        usageSummary: { promptTokens: 12, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 4 },
        error: null,
      })),
      aiAgentResume: vi.fn(async () => ({ ok: true })),
      aiAgentReject: vi.fn(async () => ({ ok: true })),
      aiAgentListPending: vi.fn(async () => []),
      aiAgentUndo: aiAgentUndoMock,
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
      aiProfileUpsert: vi.fn(async () => ({ ok: true })),
      aiProfileSetLock: vi.fn(async () => ({ ok: true })),
      aiProfileResolveProposal: vi.fn(async () => ({ ok: true })),
      aiMemoryUpdate: vi.fn(async () => ({ ok: true })),
      aiMemoryForget: vi.fn(async () => ({ ok: true, forgotten: true })),
      aiMemoryConsolidate: vi.fn(async () => ({
        scannedJournals: 0,
        scannedReviews: 0,
        extractedFacts: 0,
        promotedSemantic: 0,
        proposedProfileUpdates: 0,
        archivedByDecay: 0,
        skippedExcluded: 0,
        ranAt: '2026-12-11T10:00:00.000Z',
      })),
    };

    renderAgentPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '我刚刚喝了 350ml 水' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    const inlineUndoBtn = await screen.findByTestId('ai-completed-action-undo-agent-exec:call-water-tier-a');
    expect(inlineUndoBtn).toBeInTheDocument();
    expect(screen.queryByTestId('ai-quick-undo-banner')).not.toBeInTheDocument();

    // 若右侧工作台折叠则先展开，再切换到历史页签验证生成了可撤销记录
    const workbenchToggle = screen.getByTestId('ai-topbar-inspector-toggle');
    if (workbenchToggle.getAttribute('aria-expanded') === 'false') {
      await act(async () => {
        fireEvent.click(workbenchToggle);
      });
    }
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /历史/ }));
    });
    expect(await screen.findByTestId('ai-inspector-history-undo-agent-exec:call-water-tier-a')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(inlineUndoBtn);
    });

    await waitFor(() => {
      expect(aiAgentUndoMock).toHaveBeenCalledWith(expect.objectContaining({
        undoToken,
        toolName: 'water.setAmount',
      }));
    });
    expect(screen.queryByTestId('ai-completed-action-undo-agent-exec:call-water-tier-a')).not.toBeInTheDocument();
    expect(await screen.findByTestId('ai-completed-action-undone-agent-exec:call-water-tier-a')).toBeInTheDocument();
    expect(await screen.findByTestId('ai-inspector-history-undone-agent-exec:call-water-tier-a')).toBeInTheDocument();
  });

  it('opens a PaperModal confirmation when undo detects manual edits and retries with force=true upon confirmation (RC-5)', async () => {
    const undoToken = JSON.stringify({
      kind: 'restore-fields',
      domain: 'tasks',
      entityId: 'task-1',
      previousFields: { title: '旧标题' },
    });
    const aiAgentUndoMock = vi.fn(async (input: { force?: boolean }) => {
      if (!input.force) {
        return {
          ok: false,
          conflict: true,
          conflictMessage: '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。',
          message: '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。',
        };
      }
      return {
        ok: true,
        message: '已强制撤销任务修改',
        changedKeys: ['tasks'],
      };
    });

    const dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown> = {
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
      settings: {
        ai: {
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com',
          model: 'deepseek-chat',
          streamingEnabled: false,
          defaultReplyLength: 'detailed',
        },
      },
    };

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (request: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, request)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return {
          ok: true,
          changedKeys: applied.changedKeys,
          collections: applied.collections,
        };
      }),
      aiSecretReadStatus: vi.fn(async () => ({
        hasKey: true,
        secretVersion: 'sv-1',
        storageMode: 'safe-storage',
        updatedAt: '2026-12-22T08:00:00.000Z',
      })),
      aiListModels: vi.fn(async () => ({ ok: true, models: ['deepseek-chat'] })),
      aiWebSearchReadConfig: vi.fn(async () => ({ enabled: false, provider: 'native' })),
      aiStreamSubscribe: vi.fn(() => () => {}),
      aiAgentListPending: vi.fn(async () => []),
      aiAgentUndo: aiAgentUndoMock,
      aiAgentRun: vi.fn(async (input: { runId?: string; sessionId: string; assistantMessageId: string }) => ({
        ok: true,
        status: 'completed',
        runId: input.runId ?? 'run-undo-conflict',
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已把任务标题改好了。',
        toolTrace: [
          {
            toolCallId: 'call-task-conflict',
            toolName: 'task.updateFields',
            step: 0,
            riskTier: 'tier_a',
            status: 'succeeded',
            resultSummary: '已更新任务标题',
            undoToken,
            durationMs: 12,
          },
        ],
        usageSummary: { promptTokens: 20, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 25 },
        error: null,
      })),
      aiMemoryGetSnapshot: vi.fn(async () => ({
        profileFields: [],
        pendingProposals: [],
        memories: [],
        auditLogs: [],
        stats: { totalProfileFields: 0, pendingProposalCount: 0, activeMemoryCount: 0 },
      })),
      aiMemoryConsolidate: vi.fn(async () => ({
        promotedCount: 0,
        archivedCount: 0,
        decayedCount: 0,
        proposalCount: 0,
        ranAt: '2026-12-22T08:00:00.000Z',
      })),
    };

    renderAgentPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '把任务标题改一下' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    const inlineUndoBtn = await screen.findByTestId('ai-completed-action-undo-agent-exec:call-task-conflict');
    await act(async () => {
      fireEvent.click(inlineUndoBtn);
    });

    // 冲突弹窗出现且回复下方成果卡里的撤销按钮仍保留
    expect(await screen.findByTestId('ai-undo-conflict-modal')).toBeInTheDocument();
    expect(screen.getByText(/继续撤销会覆盖你的最新修改/)).toBeInTheDocument();
    expect(screen.getByTestId('ai-completed-action-undo-agent-exec:call-task-conflict')).toBeInTheDocument();

    // 点「保留我的修改」关闭弹窗，仍不执行强制撤销
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保留我的修改' }));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-undo-conflict-modal')).not.toBeInTheDocument();
    });
    expect(aiAgentUndoMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ai-completed-action-undo-agent-exec:call-task-conflict')).toBeInTheDocument();

    // 再次点击「撤销」并确认覆盖
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-completed-action-undo-agent-exec:call-task-conflict'));
    });
    expect(await screen.findByTestId('ai-undo-conflict-modal')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '仍然撤销并覆盖' }));
    });

    await waitFor(() => {
      expect(aiAgentUndoMock).toHaveBeenCalledWith(expect.objectContaining({
        undoToken,
        toolName: 'task.updateFields',
        force: true,
      }));
      expect(screen.queryByTestId('ai-undo-conflict-modal')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ai-completed-action-undo-agent-exec:call-task-conflict')).not.toBeInTheDocument();
      expect(screen.getByTestId('ai-completed-action-undone-agent-exec:call-task-conflict')).toBeInTheDocument();
    });
  });

  it('collapses right workbench inspector by default in drawer mode so send button stays accessible (ISS-022)', async () => {
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => ({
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
      })),
      dbUpdate: vi.fn(async () => ({})),
      aiAgentListPending: vi.fn(async () => []),
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
    };

    render(<AIAssistantPage surfaceMode="drawer" />);

    const inspector = await screen.findByTestId('ai-chat-inspector');
    expect(inspector).toHaveAttribute('data-open', 'false');
    expect(screen.getByTestId('ai-topbar-inspector-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument();
  });

  it('keeps drawer inspector closed even when local draft has chatInspectorOpen=true or pending approval arrives (ISS-027)', async () => {
    localStorage.setItem('lifemanager:ai-assistant-draft', JSON.stringify({
      version: 2,
      scopes: {
        'source:daily-summary|activeDate:2026-12-13': {
          savedAt: '2026-12-13T09:00:00.000Z',
          input: '',
          followUpInput: '',
          clarificationThread: { baseInput: '', followUps: [] },
          clarificationSelections: {},
          parseResult: null,
          chatComposerText: '抽屉内已有草稿',
          chatInspectorOpen: true,
          chatInspectorSelection: { tab: 'actions' },
        },
      },
    }));

    const dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown> = {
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
    };

    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
      ok: true,
      status: 'awaiting_approval',
      runId: input.runId ?? 'run-drawer-pending',
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '请确认以下操作。',
      pendingActions: [
        {
          toolCallId: 'call-drawer-1',
          toolName: 'task.softDelete',
          riskTier: 'tier_b',
          label: '删除任务',
          summary: '删除示例任务',
          args: { taskId: 't1' },
          expectedVersions: [],
          idempotencyKey: 'idem-drawer-1',
        },
      ],
      toolTrace: [],
      usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
      error: null,
    }));

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (request: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, request)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return {
          ok: true,
          changedKeys: applied.changedKeys,
          snapshot: dbSnapshot,
        };
      }),
      aiAgentRun: aiAgentRunMock,
      aiAgentListPending: vi.fn(async () => []),
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
    };

    render(
      <AntdApp>
        <AIAssistantPage
          surfaceMode="drawer"
          entryContext={{
            source: 'daily-summary',
            currentPage: 'daily-summary',
            sourceLabel: '每日总结',
            description: '从每日总结进入',
            activeDate: '2026-12-13',
            sourceState: {
              activeDate: '2026-12-13',
            },
            requestId: 'req-drawer-iss027',
          }}
        />
      </AntdApp>,
    );

    const inspector = await screen.findByTestId('ai-chat-inspector');
    expect(inspector).toHaveAttribute('data-open', 'false');

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我删除刚才那条示例任务' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('ai-chat-inspector')).toHaveAttribute('data-open', 'false');
    expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument();
  });

  it('keeps new conversations on agent runtime instead of leaking reflection consent across sessions (ISS-046)', async () => {
    const dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown> = {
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
    };

    const aiAgentRunMock = vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
      ok: true,
      status: 'completed',
      runId: input.runId ?? 'run-after-reflection',
      sessionId: input.sessionId,
      assistantMessageId: input.assistantMessageId,
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已通过新版智能体创建待办。',
      pendingActions: [],
      toolTrace: [],
      usageSummary: { promptTokens: 5, completionTokens: 5, cachedInputTokens: 0, steps: 1, durationMs: 2 },
      error: null,
    }));

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (request: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, request)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return {
          ok: true,
          changedKeys: applied.changedKeys,
          snapshot: dbSnapshot,
        };
      }),
      aiAgentRun: aiAgentRunMock,
      aiAgentListPending: vi.fn(async () => []),
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
    };

    renderAgentPage();

    fireEvent.click(await screen.findByRole('button', { name: '本周复盘' }));
    expect(screen.queryByTestId('reflection-consent-modal')).not.toBeInTheDocument();
    expect(await screen.findByTestId('ai-composer-active-mode')).toHaveTextContent('本周复盘');

    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(1);
    });
    expect(aiAgentRunMock.mock.calls[0]?.[0]).toMatchObject({
      explicitSkill: 'reflection-and-insights',
      explicitSkillMeta: {
        modeId: 'weekly-reflection',
        modeLabel: '本周复盘',
        hasUserSupplement: false,
      },
    });
    expect(screen.queryByTestId('ai-composer-active-mode')).not.toBeInTheDocument();

    // 在同一个会话内发送普通消息也应继续走新版智能体
    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我总结一下刚刚的重点' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(2);
    });

    // 点「+ 新对话」后发普通消息仍走新版智能体；且新会话再点「本周复盘」仍挂模式标签且无弹窗
    fireEvent.click(screen.getByTestId('ai-chat-sidebar-new'));
    const nextTextbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(nextTextbox, { target: { value: '帮我建一条明天上午十一点的待办「第五批重启验证」' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    await waitFor(() => {
      expect(aiAgentRunMock).toHaveBeenCalledTimes(3);
    });

    fireEvent.click(screen.getByTestId('ai-composer-slash-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: '本周复盘' }));
    expect(await screen.findByTestId('ai-composer-active-mode')).toHaveTextContent('本周复盘');
    expect(screen.queryByTestId('reflection-consent-modal')).not.toBeInTheDocument();
  });

  it('restores the last active workbench session across entry scopes after restart without affecting drawers (ISS-047)', async () => {
    const olderScopeSession = {
      id: 'session-older-daily',
      title: '更早的每日总结会话',
      source: 'daily-summary' as const,
      topicKey: 'source:daily-summary|activeDate:2026-12-17',
      activeDate: '2026-12-17',
      runtimeSettings: {
        mode: 'standard' as const,
        model: 'deepseek-chat',
        temperature: 0.7,
        topP: 1,
        streaming: true,
        reasoningEffort: 'default' as const,
        replyLength: 'detailed' as const,
        autoCollapseThinking: true,
      },
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      createdAt: '2026-12-17T01:00:00.000Z',
      updatedAt: '2026-12-17T01:05:00.000Z',
      archivedAt: null,
    };

    const latestWorkbenchSession = {
      id: 'session-new-wb-restart',
      title: '重启后应恢复的简洁联网会话',
      source: 'ai-assistant' as const,
      topicKey: 'source:ai-assistant',
      activeDate: '2026-12-17',
      runtimeSettings: {
        mode: 'standard' as const,
        model: 'deepseek-chat',
        temperature: 0.7,
        topP: 1,
        streaming: true,
        reasoningEffort: 'default' as const,
        replyLength: 'concise' as const,
        autoCollapseThinking: true,
      },
      toolState: {
        localRecords: true,
        webSearch: true,
        knowledgeBase: false,
        mcp: false,
      },
      createdAt: '2026-12-17T01:10:00.000Z',
      updatedAt: '2026-12-17T01:15:00.000Z',
      archivedAt: null,
    };

    const dbSnapshot: ChatCollectionsSnapshot & Record<string, unknown> = {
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
      aiChatSessions: [olderScopeSession, latestWorkbenchSession],
      aiChatMessages: [
        {
          id: 'msg-older-1',
          sessionId: 'session-older-daily',
          role: 'assistant',
          createdAt: '2026-12-17T01:05:00.000Z',
          text: '我是较早的每日总结旧会话内容',
          blocks: [{ kind: 'text', text: '我是较早的每日总结旧会话内容' }],
          status: 'complete',
        },
        {
          id: 'msg-new-1',
          sessionId: 'session-new-wb-restart',
          role: 'assistant',
          createdAt: '2026-12-17T01:15:00.000Z',
          text: '我是关闭前最后聊过的新工作台会话',
          blocks: [{ kind: 'text', text: '我是关闭前最后聊过的新工作台会话' }],
          status: 'complete',
        },
      ],
      aiActionProposals: [],
      aiActionExecutions: [],
      aiMemoryCards: [],
      settings: { general: {}, interface: {}, ai: {} },
    };

    localStorage.setItem('lifemanager:ai-chat-last-workbench-session', 'session-new-wb-restart');

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (request: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, request)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return {
          ok: true,
          changedKeys: applied.changedKeys,
          snapshot: dbSnapshot,
        };
      }),
      aiAgentRun: vi.fn(),
      aiAgentListPending: vi.fn(async () => []),
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
    };

    const workbenchRender = render(
      <AntdApp>
        <AIAssistantPage
          surfaceMode="workbench"
          entryContext={{
            source: 'daily-summary',
            currentPage: 'daily-summary',
            sourceLabel: '每日总结',
            description: '从每日总结进入',
            activeDate: '2026-12-17',
            sourceState: {
              activeDate: '2026-12-17',
            },
            requestId: 'req-restart-wb',
          }}
        />
      </AntdApp>,
    );

    expect(await screen.findByText('我是关闭前最后聊过的新工作台会话')).toBeInTheDocument();
    expect(screen.queryByText('我是较早的每日总结旧会话内容')).toBeNull();
    expect(screen.getByTestId('ai-composer-flag-web-search')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ai-chat-model-trigger'));
    const conciseOption = screen
      .getAllByTestId('ai-chat-reply-length-option')
      .find((el) => el.getAttribute('data-reply-length') === 'concise');
    expect(conciseOption).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('ai-composer-tools-trigger'));
    expect(screen.getByRole('menuitemcheckbox', { name: '联网增强' })).toHaveAttribute('aria-pressed', 'true');

    workbenchRender.unmount();

    // 抽屉模式仍严格隔离到当前页 scope，不受工作台最近指针干扰
    render(
      <AntdApp>
        <AIAssistantPage
          surfaceMode="drawer"
          entryContext={{
            source: 'daily-summary',
            currentPage: 'daily-summary',
            sourceLabel: '每日总结',
            description: '从每日总结进入',
            activeDate: '2026-12-17',
            sourceState: {
              activeDate: '2026-12-17',
            },
            requestId: 'req-restart-drawer',
          }}
        />
      </AntdApp>,
    );

    expect(await screen.findByText('我是较早的每日总结旧会话内容')).toBeInTheDocument();
    expect(screen.queryByText('我是关闭前最后聊过的新工作台会话')).toBeNull();
  });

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

  it('BUG-05a: shares pending approval edits and selection between Inspector full card and inline chat card', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const pendingRunsStore: AgentPendingRunSummary[] = [];
    const aiAgentResumeMock = vi.fn(async (input: {
      runId: string;
      approvedToolCallIds?: string[];
      modifiedArgsByToolCallId?: Record<string, Record<string, unknown>>;
    }): Promise<AgentRunResult> => ({
      ok: true,
      status: 'completed',
      runId: input.runId,
      sessionId: 'session-shared-approval',
      assistantMessageId: 'msg-shared-approval',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已按你的微调保存任务。',
      toolTrace: [],
      usageSummary: { promptTokens: 20, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 40 },
      error: null,
    }));

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
        const runId = input.runId ?? 'run-shared-approval';
        const pendingActions = [
          {
            toolCallId: 'tc-shared-task',
            toolName: 'task.create',
            riskTier: 'tier_b' as const,
            label: '新建任务：复习线代',
            summary: '新建任务「复习线代」（2026-12-12）',
            args: { title: '复习线代', planDate: '2026-12-12' },
            expectedVersions: [],
            idempotencyKey: 'idem-shared-1',
          },
          {
            toolCallId: 'tc-shared-note',
            toolName: 'notes.create_note',
            riskTier: 'tier_b' as const,
            label: '新建笔记：复习提纲',
            summary: '写入提纲笔记',
            args: { relativePath: '复习提纲.md', content: '第一章矩阵' },
            expectedVersions: [],
            idempotencyKey: 'idem-shared-2',
          },
        ];
        pendingRunsStore.push({
          runId,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          status: 'awaiting_approval',
          pendingActions,
          expiresAt: '2099-01-01T00:00:00.000Z',
          createdAt: '2026-12-11T10:00:00.000Z',
          updatedAt: '2026-12-11T10:00:00.000Z',
        });
        return {
          ok: true,
          status: 'awaiting_approval',
          runId,
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '已整理 2 项待确认操作。',
          toolTrace: [],
          pendingActions,
          usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 20 },
          error: null,
        };
      }),
      aiAgentResume: aiAgentResumeMock,
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'r', status: 'rejected' as const, message: 'ok' })),
      aiAgentListPending: vi.fn(async () => [...pendingRunsStore]),
      aiAgentUndo: vi.fn(async () => ({ ok: true, message: '已撤销' })),
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
    } as unknown as Window['electronAPI'];

    renderAgentPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '帮我安排线代复习并建笔记' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    expect(await screen.findByText('已整理 2 项待确认操作。')).toBeInTheDocument();

    // 点击流内卡「在工作台细调」展开右侧工作台完整编辑卡
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '在工作台细调' }));
    });
    const inspector = screen.getByTestId('ai-chat-inspector');
    expect(inspector).toHaveAttribute('data-open', 'true');

    // 在右侧工作台修改标题与日期，并取消勾选第二项
    const taskGroup = within(inspector).getByRole('group', { name: '新建任务：复习线代' });
    await act(async () => {
      fireEvent.change(within(taskGroup).getByLabelText('标题'), {
        target: { value: '线代特征值专项复习' },
      });
      fireEvent.change(within(taskGroup).getByLabelText('计划日期'), {
        target: { value: '2026-12-18' },
      });
      fireEvent.click(within(inspector).getByRole('checkbox', { name: '新建笔记：复习提纲' }));
    });

    // 回到主聊天流内联摘要卡点击「确认执行（已选 1/2 项）」：工作台修改与勾选 100% 保留
    const inlineApproveBtn = screen.getByRole('button', { name: '确认执行（已选 1/2 项）' });
    await act(async () => {
      fireEvent.click(inlineApproveBtn);
    });

    await waitFor(() => {
      expect(aiAgentResumeMock).toHaveBeenCalledTimes(1);
    });
    expect(aiAgentResumeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        approvedToolCallIds: ['tc-shared-task'],
        modifiedArgsByToolCallId: {
          'tc-shared-task': {
            title: '线代特征值专项复习',
            planDate: '2026-12-18',
          },
        },
      }),
    );
  });

  it('BUG-04: calls aiAgentRefreshPending on conflict, preserves card with honest error on failure, and refreshes on success', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const pendingRunsStore: AgentPendingRunSummary[] = [];
    const aiAgentResumeMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 'error',
        runId: 'run-conflict-refresh',
        sessionId: 'session-conflict',
        assistantMessageId: 'msg-conflict',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 5 },
        error: {
          code: 'version_conflict',
          message: '数据版本冲突：任务已被修改',
          retryable: false,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 'completed',
        runId: 'run-conflict-refresh',
        sessionId: 'session-conflict',
        assistantMessageId: 'msg-conflict',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '冲突刷新后已成功执行。',
        toolTrace: [],
        usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 15 },
        error: null,
      });

    const aiAgentRefreshPendingMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        runId: 'run-conflict-refresh',
        status: 'error',
        message: '待确认快照暂时不可用，请重试',
      })
      .mockImplementationOnce(async ({ runId }: { runId: string }) => {
        const current = pendingRunsStore.find((item) => item.runId === runId)!;
        const refreshed: AgentPendingRunSummary = {
          ...current,
          updatedAt: '2026-12-11T10:15:00.000Z',
          pendingActions: current.pendingActions.map((action) => ({
            ...action,
            expectedVersions: [
              { collection: 'tasks', entityId: 'task-1', expectedUpdatedAt: '2026-12-11T10:14:00.000Z' },
            ],
          })),
        };
        pendingRunsStore[0] = refreshed;
        return {
          ok: true,
          runId,
          status: 'refreshed',
          message: '已重新采集最新数据版本',
          pendingRun: refreshed,
        };
      });

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => {
        const pendingActions = [
          {
            toolCallId: 'tc-conflict-1',
            toolName: 'task.updateFields',
            riskTier: 'tier_b' as const,
            label: '修改任务日期',
            summary: '把高数复习改到明天',
            args: { taskId: 'task-1', changes: { planDate: '2026-12-12' } },
            expectedVersions: [
              { collection: 'tasks', entityId: 'task-1', expectedUpdatedAt: '2026-12-11T09:00:00.000Z' },
            ],
            idempotencyKey: 'idem-conflict-1',
          },
        ];
        pendingRunsStore.push({
          runId: 'run-conflict-refresh',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          status: 'awaiting_approval',
          pendingActions,
          expiresAt: '2099-01-01T00:00:00.000Z',
          createdAt: '2026-12-11T10:00:00.000Z',
          updatedAt: '2026-12-11T10:00:00.000Z',
        });
        return {
          ok: true,
          status: 'awaiting_approval',
          runId: 'run-conflict-refresh',
          sessionId: input.sessionId,
          assistantMessageId: input.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'morning',
          replyText: '请确认修改任务日期。',
          toolTrace: [],
          pendingActions,
          usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 20 },
          error: null,
        };
      }),
      aiAgentResume: aiAgentResumeMock,
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'run-conflict-refresh', status: 'rejected' as const, message: 'ok' })),
      aiAgentRefreshPending: aiAgentRefreshPendingMock,
      aiAgentListPending: vi.fn(async () => [...pendingRunsStore]),
      aiAgentUndo: vi.fn(async () => ({ ok: true, message: '已撤销' })),
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
    } as unknown as Window['electronAPI'];

    renderAgentPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '把高数复习改到明天' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });
    expect(await screen.findByText('请确认修改任务日期。')).toBeInTheDocument();

    // 1) 首次确认触发版本冲突
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });
    expect((await screen.findAllByTestId('ai-agent-conflict-run-conflict-refresh')).length).toBeGreaterThanOrEqual(1);

    // 2) 首次点「刷新最新数据」接口返回失败：不得静默蒸发卡片，不得显示假成功，诚实展示错误
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: /刷新最新数据/ }))[0]!);
    });
    expect(aiAgentRefreshPendingMock).toHaveBeenCalledWith({ runId: 'run-conflict-refresh' });
    expect(screen.getAllByTestId('ai-agent-pending-approval-run-conflict-refresh').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('待确认快照暂时不可用，请重试').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('已重新加载最新状态，可再次确认')).toBeNull();

    // 3) 再次点「刷新最新数据」成功：清除冲突告警并可再次确认完成
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: /刷新最新数据/ }))[0]!);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-agent-conflict-run-conflict-refresh')).toBeNull();
    });
    await act(async () => {
      fireEvent.click((await screen.findAllByRole('button', { name: '确认执行' }))[0]!);
    });
    expect(await screen.findByText('冲突刷新后已成功执行。')).toBeInTheDocument();
  });

  it('decouples agent-undo-token quick undo bar into turn orchestration without candidate actions', async () => {
    const dbSnapshot = createEmptyDbSnapshot();
    const aiAgentUndoMock = vi.fn(async () => ({ ok: true, message: '已撤销自动补录' }));

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => dbSnapshot),
      dbUpdate: vi.fn(async () => dbSnapshot),
      dbChatRead: vi.fn(async (req: ChatCollectionReadRequest) =>
        readFromChatCollections(dbSnapshot, req)),
      dbChatMutate: vi.fn(async (mutation: ChatCollectionMutation) => {
        const applied = applyChatCollectionMutation(dbSnapshot, mutation);
        Object.assign(dbSnapshot, applied.collections);
        return { changedKeys: applied.changedKeys, collections: applied.collections };
      }),
      aiAgentRun: vi.fn(async (input: AgentRunInput): Promise<AgentRunResult> => ({
        ok: true,
        status: 'completed',
        runId: input.runId ?? 'run-undo-direct',
        sessionId: input.sessionId,
        assistantMessageId: input.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已帮你记录 250ml 饮水。',
        toolTrace: [
          {
            toolCallId: 'tc-water-1',
            toolName: 'water.add',
            step: 1,
            riskTier: 'tier_a',
            status: 'succeeded',
            argumentSummary: '250ml',
            resultSummary: '已记录饮水 250ml',
            undoToken: 'undo-token-water-1',
            durationMs: 12,
          },
        ],
        usageSummary: { promptTokens: 10, completionTokens: 10, cachedInputTokens: 0, steps: 1, durationMs: 20 },
        error: null,
      })),
      aiAgentListPending: vi.fn(async () => []),
      aiAgentUndo: aiAgentUndoMock,
      aiStreamSubscribe: vi.fn(() => () => undefined),
      aiMemoryGetSnapshot: vi.fn(async () => memorySnapshotState),
    } as unknown as Window['electronAPI'];

    renderAgentPage();

    const textbox = await screen.findByRole('textbox', { name: 'AI 输入' });
    await act(async () => {
      fireEvent.change(textbox, { target: { value: '喝了 250ml 水' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    });

    const inlineUndoBtn = await screen.findByTestId('ai-completed-action-undo-agent-exec:tc-water-1');
    await act(async () => {
      fireEvent.click(inlineUndoBtn);
    });

    await waitFor(() => {
      expect(aiAgentUndoMock).toHaveBeenCalledWith(
        expect.objectContaining({
          undoToken: 'undo-token-water-1',
          toolName: 'water.add',
        }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-completed-action-undo-agent-exec:tc-water-1')).toBeNull();
      expect(screen.getByTestId('ai-completed-action-undone-agent-exec:tc-water-1')).toBeInTheDocument();
    });
  });
});
