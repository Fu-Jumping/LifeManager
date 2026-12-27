import { v4 as uuidv4 } from 'uuid';
import {
  aiChatRepository,
  type AIChatRepository,
} from '../repositories/aiChatRepository';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
  AIChatMessageStatus,
  AIChatSession,
  AIModelRuntimeSettings,
  AIAssistantEntrySource,
} from '../types/ai';

export interface AIChatCommands {
  createSession(input: {
    assistantProfileId?: string;
    source: AIAssistantEntrySource;
    activeDate?: string;
    title?: string;
    runtimeSettings?: AIModelRuntimeSettings;
    nowIso?: string;
  }): Promise<AIChatSession>;
  appendUserMessage(input: {
    sessionId: string;
    text: string;
    nowIso?: string;
  }): Promise<AIChatMessage>;
  appendAssistantMessage(input: {
    sessionId: string;
    blocks: AIChatBlock[];
    text?: string;
    status?: AIChatMessageStatus;
    errorMessage?: string;
    nowIso?: string;
  }): Promise<AIChatMessage>;
  saveActionProposals(proposals: AIActionProposal[]): Promise<AIActionProposal[]>;
  saveActionExecution(execution: AIActionExecution): Promise<AIActionExecution[]>;
  updateActionProposalStatus(
    proposalId: string,
    patch: Pick<AIActionProposal, 'status'> & Partial<Pick<AIActionProposal, 'failureMessage'>>,
  ): Promise<AIActionProposal[]>;
}

/**
 * @deprecated 零生产调用的历史命令封装（AI-173）：现代 AI 工作台已改为直接通过
 * `aiChatRepository` 与 `useAIChatSessionStore` 管理会话持久化。
 * 保留导出仅兼容潜在旧调用与测试。
 */
export const createAIChatCommands = (
  deps: {
    repository?: AIChatRepository;
    createId?: () => string;
  } = {},
): AIChatCommands => {
  const repository = deps.repository ?? aiChatRepository;
  const createId = deps.createId ?? uuidv4;

  return {
    createSession: async (input) => {
      const nowIso = input.nowIso ?? new Date().toISOString();
      const session: AIChatSession = {
        id: createId(),
        title: input.title?.trim() || 'AI 助手',
        source: input.source,
        assistantProfileId: input.assistantProfileId,
        activeDate: input.activeDate,
        runtimeSettings: input.runtimeSettings,
        createdAt: nowIso,
        updatedAt: nowIso,
        archivedAt: null,
      };
      await repository.saveSession(session);
      return session;
    },
    appendUserMessage: async (input) => {
      const nowIso = input.nowIso ?? new Date().toISOString();
      const message: AIChatMessage = {
        id: createId(),
        sessionId: input.sessionId,
        role: 'user',
        createdAt: nowIso,
        text: input.text,
        blocks: [{ kind: 'text', text: input.text }],
        status: 'complete',
      };
      await repository.appendMessage(message);
      return message;
    },
    appendAssistantMessage: async (input) => {
      const nowIso = input.nowIso ?? new Date().toISOString();
      const message: AIChatMessage = {
        id: createId(),
        sessionId: input.sessionId,
        role: 'assistant',
        createdAt: nowIso,
        text: input.text,
        blocks: input.blocks,
        status: input.status ?? 'complete',
        errorMessage: input.errorMessage,
      };
      await repository.appendMessage(message);
      return message;
    },
    saveActionProposals: (proposals) => repository.saveProposals(proposals),
    saveActionExecution: (execution) => repository.saveExecution(execution),
    updateActionProposalStatus: (proposalId, patch) =>
      repository.updateProposalStatus(proposalId, patch),
  };
};

const defaultAIChatCommands = createAIChatCommands();

export const createSession = defaultAIChatCommands.createSession;
export const appendUserMessage = defaultAIChatCommands.appendUserMessage;
export const appendAssistantMessage = defaultAIChatCommands.appendAssistantMessage;
export const saveActionProposals = defaultAIChatCommands.saveActionProposals;
export const saveActionExecution = defaultAIChatCommands.saveActionExecution;
export const updateActionProposalStatus = defaultAIChatCommands.updateActionProposalStatus;
