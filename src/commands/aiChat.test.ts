// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAIChatCommands } from './aiChat';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
} from '../types/ai';

const NOW = '2026-05-24T09:00:00.000Z';

const createRepository = () => {
  const sessions: AIChatSession[] = [];
  const messages: AIChatMessage[] = [];
  const proposals: AIActionProposal[] = [];
  const executions: AIActionExecution[] = [];

  return {
    sessions,
    messages,
    proposals,
    executions,
    repository: {
      readSessions: vi.fn(async () => sessions),
      readMessages: vi.fn(async (sessionId: string) =>
        messages.filter((message) => message.sessionId === sessionId)),
      readProposals: vi.fn(async (sessionId: string) =>
        proposals.filter((proposal) => proposal.sessionId === sessionId)),
      readExecutions: vi.fn(async (sessionId: string) =>
        executions.filter((execution) =>
          proposals.some((proposal) =>
            proposal.sessionId === sessionId && proposal.id === execution.proposalId))),
      saveSession: vi.fn(async (session: AIChatSession) => {
        const index = sessions.findIndex((item) => item.id === session.id);
        if (index >= 0) {
          sessions[index] = session;
        } else {
          sessions.push(session);
        }
        return sessions;
      }),
      archiveSession: vi.fn(),
      appendMessage: vi.fn(async (message: AIChatMessage) => {
        messages.push(message);
        return messages;
      }),
      saveProposals: vi.fn(async (nextProposals: AIActionProposal[]) => {
        proposals.push(...nextProposals);
        return proposals;
      }),
      saveExecution: vi.fn(async (execution: AIActionExecution) => {
        executions.push(execution);
        return executions;
      }),
      updateProposalStatus: vi.fn(async (
        proposalId: string,
        patch: Pick<AIActionProposal, 'status'> & Partial<Pick<AIActionProposal, 'failureMessage'>>,
      ) => {
        const proposal = proposals.find((item) => item.id === proposalId);
        if (proposal) {
          Object.assign(proposal, patch);
        }
        return proposals;
      }),
    } as unknown as import('../repositories/aiChatRepository').AIChatRepository,
  };
};

describe('aiChat commands', () => {
  it('creates a local chat session with deterministic ids and timestamps', async () => {
    const store = createRepository();
    const commands = createAIChatCommands({
      repository: store.repository,
      createId: () => 'session-1',
    });

    const session = await commands.createSession({
      source: 'ai-assistant',
      activeDate: '2026-05-24',
      title: '测试会话',
      nowIso: NOW,
    });

    expect(session).toMatchObject({
      id: 'session-1',
      title: '测试会话',
      source: 'ai-assistant',
      activeDate: '2026-05-24',
      createdAt: NOW,
      updatedAt: NOW,
      archivedAt: null,
    });
    expect(store.repository.saveSession).toHaveBeenCalledWith(session);
  });

  it('appends user and assistant messages through the repository', async () => {
    const store = createRepository();
    const ids = ['user-message-1', 'assistant-message-1'];
    const commands = createAIChatCommands({
      repository: store.repository,
      createId: () => ids.shift() ?? 'fallback-id',
    });

    const userMessage = await commands.appendUserMessage({
      sessionId: 'session-1',
      text: '把统计页导出改到明天',
      nowIso: NOW,
    });
    const assistantMessage = await commands.appendAssistantMessage({
      sessionId: 'session-1',
      blocks: [{ kind: 'text', text: '我准备修改任务。' }],
      status: 'complete',
      nowIso: NOW,
    });

    expect(userMessage).toMatchObject({
      id: 'user-message-1',
      role: 'user',
      text: '把统计页导出改到明天',
    });
    expect(assistantMessage).toMatchObject({
      id: 'assistant-message-1',
      role: 'assistant',
      status: 'complete',
    });
    expect(store.messages).toHaveLength(2);
  });

  it('saves proposals, executions, and proposal status updates', async () => {
    const store = createRepository();
    const commands = createAIChatCommands({
      repository: store.repository,
      createId: () => 'unused-id',
    });
    const proposal: AIActionProposal = {
      id: 'proposal-1',
      sessionId: 'session-1',
      messageId: 'message-1',
      toolName: 'task.updateFields',
      title: '调整任务日期',
      summary: '改到明天',
      arguments: { taskId: 'task-export-1', planDate: '2026-05-25' },
      riskLevel: 'low',
      executionMode: 'auto',
      confidence: 0.9,
      targetRefs: [],
      createdAt: NOW,
      status: 'pending',
    };
    const execution: AIActionExecution = {
      id: 'execution-1',
      proposalId: proposal.id,
      executedAt: NOW,
      executor: 'auto',
      commandName: 'task.updateFields',
      resultSummary: '已改到明天',
      undoAvailable: true,
    };

    await commands.saveActionProposals([proposal]);
    await commands.saveActionExecution(execution);
    await commands.updateActionProposalStatus('proposal-1', { status: 'executed' });

    expect(store.proposals[0]?.status).toBe('executed');
    expect(store.executions[0]).toBe(execution);
  });
});
