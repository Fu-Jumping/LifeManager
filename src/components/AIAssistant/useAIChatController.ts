import { useCallback, useState } from 'react';
import type {
  AIAssistantDefaultToolState,
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
  AIModelRuntimeSettings,
} from '../../types/ai';

export type AIInspectorTab = 'candidates' | 'actions' | 'evidence' | 'tools' | 'history';

export interface AIInspectorSelection {
  tab: AIInspectorTab;
  blockId?: string;
  candidatePath?: string;
  proposalId?: string;
  executionId?: string;
  citationId?: string;
  toolCallId?: string;
}

export interface AIClarificationAnswerInput {
  questionId: string;
  optionId?: string;
  text?: string;
}

export interface UseAIChatControllerOptions {
  initialSession?: AIChatSession | null;
  initialMessages?: AIChatMessage[];
  initialProposals?: AIActionProposal[];
  initialExecutions?: AIActionExecution[];
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  onSendMessage?: (text: string) => Promise<{
    userMessage: AIChatMessage;
    assistantMessage: AIChatMessage;
    proposals?: AIActionProposal[];
    executions?: AIActionExecution[];
  } | void>;
  onClearMessages?: () => Promise<void>;
  onClearContext?: () => Promise<void>;
  onConfirmProposal?: (proposalId: string) => Promise<void>;
  onRejectProposal?: (proposalId: string) => Promise<void>;
  onUndoExecution?: (executionId: string) => Promise<void>;
  onAnswerClarification?: (input: AIClarificationAnswerInput) => Promise<void>;
}

export interface AIChatHydrationInput {
  session?: AIChatSession | null;
  messages?: AIChatMessage[];
  proposals?: AIActionProposal[];
  executions?: AIActionExecution[];
  composerText?: string;
  inspectorOpen?: boolean;
  inspectorSelection?: AIInspectorSelection | null;
}

export interface UseAIChatControllerResult {
  activeSession: AIChatSession | null;
  messages: AIChatMessage[];
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  composerText: string;
  chatBusy: boolean;
  inspectorOpen: boolean;
  inspectorSelection: AIInspectorSelection | null;
  hydrate: (input: AIChatHydrationInput) => void;
  setComposerText: (value: string) => void;
  sendMessage: (overrideText?: string) => Promise<void>;
  clearMessages: () => Promise<void>;
  clearContext: () => Promise<void>;
  openInspector: (selection: AIInspectorSelection) => void;
  closeInspector: () => void;
  confirmProposal: (proposalId: string) => Promise<void>;
  rejectProposal: (proposalId: string) => Promise<void>;
  undoExecution: (executionId: string) => Promise<void>;
  answerClarification: (input: AIClarificationAnswerInput) => Promise<void>;
}

export const useAIChatController = (
  options: UseAIChatControllerOptions,
): UseAIChatControllerResult => {
  const [activeSession, setActiveSession] = useState<AIChatSession | null>(
    options.initialSession ?? null,
  );
  const [messages, setMessages] = useState<AIChatMessage[]>(options.initialMessages ?? []);
  const [proposals, setProposals] = useState<AIActionProposal[]>(
    options.initialProposals ?? [],
  );
  const [executions, setExecutions] = useState<AIActionExecution[]>(
    options.initialExecutions ?? [],
  );
  const [composerText, setComposerText] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  // 设计稿（87_534）详情面板默认展开；抽屉草稿 hydrate 时可覆盖。
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorSelection, setInspectorSelection] =
    useState<AIInspectorSelection | null>(null);

  const hydrate = useCallback((input: AIChatHydrationInput) => {
    if ('session' in input) {
      setActiveSession(input.session ?? null);
    }
    if (input.messages) {
      setMessages(input.messages);
    }
    if (input.proposals) {
      setProposals(input.proposals);
    }
    if (input.executions) {
      setExecutions(input.executions);
    }
    if (typeof input.composerText === 'string') {
      setComposerText(input.composerText);
    }
    if (typeof input.inspectorOpen === 'boolean') {
      setInspectorOpen(input.inspectorOpen);
    }
    if ('inspectorSelection' in input) {
      setInspectorSelection(input.inspectorSelection ?? null);
    }
  }, []);

  const openInspector = useCallback((selection: AIInspectorSelection) => {
    setInspectorSelection(selection);
    setInspectorOpen(true);
  }, []);

  const closeInspector = useCallback(() => {
    setInspectorOpen(false);
  }, []);

  const sendMessage = useCallback(async (overrideText?: string) => {
    const text = (typeof overrideText === 'string' ? overrideText : composerText).trim();
    if (!text || chatBusy) {
      return;
    }

    // 乐观上屏（2026-10-12 主流智能体第二轮）：发送瞬间用户气泡进流、输入框立即清空，
    // 完成后用编排器返回的正式消息替换乐观消息；抛错时回滚并还原输入内容。
    const optimisticId = `ai-chat-optimistic:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const optimisticMessage: AIChatMessage = {
      id: optimisticId,
      sessionId: activeSession?.id ?? 'session-pending',
      role: 'user',
      createdAt: new Date().toISOString(),
      text,
      status: 'complete',
      blocks: [{ kind: 'text', text }],
    };

    setChatBusy(true);
    setMessages((current) => [...current, optimisticMessage]);
    if (typeof overrideText !== 'string') {
      setComposerText('');
    }

    try {
      const result = await options.onSendMessage?.(text);
      if (result) {
        setMessages((current) => [
          ...current.filter((message) => message.id !== optimisticId),
          result.userMessage,
          result.assistantMessage,
        ]);
        if (result.proposals) {
          setProposals((current) => [...current, ...result.proposals!]);
        }
        if (result.executions) {
          setExecutions((current) => [...current, ...result.executions!]);
        }
      }
    } catch (error) {
      setMessages((current) => current.filter((message) => message.id !== optimisticId));
      if (typeof overrideText !== 'string') {
        setComposerText(text);
      }
      throw error;
    } finally {
      setChatBusy(false);
    }
  }, [activeSession?.id, chatBusy, composerText, options]);

  const clearMessages = useCallback(async () => {
    await options.onClearMessages?.();
    setMessages([]);
    setProposals([]);
    setExecutions([]);
  }, [options]);

  const clearContext = useCallback(async () => {
    await options.onClearContext?.();
    setMessages((current) => current.map((message) => ({
      ...message,
      contextExcluded: true,
    })));
  }, [options]);

  const confirmProposal = useCallback(async (proposalId: string) => {
    await options.onConfirmProposal?.(proposalId);
  }, [options]);

  const rejectProposal = useCallback(async (proposalId: string) => {
    await options.onRejectProposal?.(proposalId);
  }, [options]);

  const undoExecution = useCallback(async (executionId: string) => {
    await options.onUndoExecution?.(executionId);
  }, [options]);

  const answerClarification = useCallback(async (input: AIClarificationAnswerInput) => {
    await options.onAnswerClarification?.(input);
  }, [options]);

  return {
    activeSession,
    messages,
    proposals,
    executions,
    runtimeSettings: options.runtimeSettings,
    toolState: options.toolState,
    composerText,
    chatBusy,
    inspectorOpen,
    inspectorSelection,
    hydrate,
    setComposerText,
    sendMessage,
    clearMessages,
    clearContext,
    openInspector,
    closeInspector,
    confirmProposal,
    rejectProposal,
    undoExecution,
    answerClarification,
  };
};
