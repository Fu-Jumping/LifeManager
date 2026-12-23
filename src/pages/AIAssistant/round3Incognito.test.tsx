import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntdApp } from 'antd';
import AIAssistantPage from './index';
import { aiChatRepository } from '../../repositories/aiChatRepository';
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
      aiAgentReject: vi.fn(async () => ({ ok: true, runId: 'r', status: 'rejected', message: 'ok' })),
      aiAgentListPending: vi.fn(async () => []),
      aiAgentUndo: vi.fn(async () => ({ ok: true, message: '已撤销' })),
      aiStreamSubscribe: vi.fn(() => () => undefined),
    };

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
});
