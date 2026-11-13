import { useCallback, useEffect, useRef, useState } from 'react';import type {
  AIAssistantDefaultToolState,
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
  AIChatPendingCandidateRef,
  AIChatSession,
  AIAssistantParsePayload,
  AIModelRuntimeSettings,
} from '../../types/ai';
import type { AIChatStreamEvent } from '../../types/aiStream';
import {
  buildPendingCandidateRefs,
  mergePendingCandidateRefs,
} from '../../services/aiChat/pendingCandidateCarryOver';

export type AIInspectorTab = 'candidates' | 'actions' | 'evidence' | 'history';

export interface AIInspectorSelection {
  tab: AIInspectorTab;
  /** 候选快照定位键：承载消息 id（历史字段名沿用，避免破坏草稿 / 持久化合同）。 */
  blockId?: string;
  candidatePath?: string;
  proposalId?: string;
  executionId?: string;
  citationId?: string;
}

export interface AIClarificationAnswerInput {
  questionId: string;
  optionId?: string;
  text?: string;
}

/**
 * 渲染收敛测试观察计数器（流式#1/#2/#6 验收线）。
 * 消息行（chatMessageItem）/ 右栏面板（inspectorPanel）/ 输入区（composerBar）
 * 在 effect 期自增：组件真实提交渲染时执行一次，memo 命中跳过渲染时不执行；
 * 仅供对应 .test.tsx 断言渲染收敛，生产代码不读取。
 * 计数器集中在控制器文件导出：组件文件受 react-refresh 单组件导出约束，
 * 不能承载非组件导出；自增发生在 effect 期，不触碰渲染期纯度约束。
 */
export const aiAssistantRenderCounters = {
  chatMessageItem: 0,
  inspectorPanel: 0,
  composerBar: 0,
};

/** 流式轮次句柄：控制器生成 runId，页面把 runId/onDelta 传给编排器。 */
export interface AIChatTurnStreamHandle {
  runId: string;
  onDelta: (event: AIChatStreamEvent) => void;
}

export interface UseAIChatControllerOptions {
  initialSession?: AIChatSession | null;
  initialMessages?: AIChatMessage[];
  initialProposals?: AIActionProposal[];
  initialExecutions?: AIActionExecution[];
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  /** 全局设置里的流式开关：开启时发送走「占位消息 + delta 增量拼接」路径。 */
  streamingEnabled?: boolean;
  onSendMessage?: (
    text: string,
    stream?: AIChatTurnStreamHandle,
  ) => Promise<{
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
  /** 会话级候选池内存态（S2）：每轮 capture 候选入池，确认/清上下文/切会话增删。 */
  pendingCandidates: AIChatPendingCandidateRef[];
  removePendingCandidates: (
    predicate: (ref: AIChatPendingCandidateRef) => boolean,
  ) => void;
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  composerText: string;
  chatBusy: boolean;
  /** 流式增量版本号：随 delta 批次递增，供滚动跟随信号（scrollSignal）同源触发。 */
  streamVersion: number;
  inspectorOpen: boolean;
  inspectorSelection: AIInspectorSelection | null;
  hydrate: (input: AIChatHydrationInput) => void;
  setComposerText: (value: string) => void;
  sendMessage: (overrideText?: string) => Promise<void>;
  clearMessages: () => Promise<void>;
  clearContext: () => Promise<void>;
  /** 打开具体项：合并语义，保留当前定位字段。 */
  openInspector: (selection: AIInspectorSelection) => void;
  /** 只切换页签：清空全部定位字段，避免旧提案 / 依据 / 候选轮次残留。 */
  selectTab: (tab: AIInspectorTab) => void;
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
  const [streamVersion, setStreamVersion] = useState(0);
  // 设计稿（87_534）详情面板默认展开；抽屉草稿 hydrate 时可覆盖。
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorSelection, setInspectorSelection] =
    useState<AIInspectorSelection | null>(null);
  // 会话级候选池内存态（S2）：source of truth 在 controller；会话实体上的
  // lastPendingCandidates 只是恢复快照。切换会话/新会话重置为该会话快照，
  // 清空上下文整池清空（与上下文水位同语义：被排除候选不再沿用）。
  const [pendingCandidates, setPendingCandidates] = useState<AIChatPendingCandidateRef[]>(
    options.initialSession?.lastPendingCandidates ?? [],
  );

  // 挂载态（流式#5）：flush 定时器回调与轮次收口在卸载后不再触发 setState。
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 流式#1 渲染收敛：命令回调经 latest-ref 读取 options，方法引用跨渲染稳定，
  // 页面侧以这些方法为依赖的 useCallback 不会被 options 字面量逐渲染重建击穿。
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const hydrate = useCallback((input: AIChatHydrationInput) => {
    if ('session' in input) {
      setActiveSession(input.session ?? null);
      // S2：会话切换/恢复时候选池重置为目标会话快照（旧数据缺省空池）。
      setPendingCandidates(input.session?.lastPendingCandidates ?? []);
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
    // 打开具体项时才用合并语义：新 selection 未显式给出的定位字段
    // （citationId/blockId/proposalId 等）从当前 selection 保留。
    setInspectorSelection((current) => ({ ...current, ...selection }));
    setInspectorOpen(true);
  }, []);

  /** 页签切换与「打开具体项」解耦：只写 tab，清空定位字段。 */
  const selectTab = useCallback((tab: AIInspectorTab) => {
    setInspectorSelection({ tab });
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
    const turnId = `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const optimisticId = `ai-chat-optimistic:${turnId}`;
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

    // 流式路径（真流式，非打字机模拟）：占位 assistant 消息即时进流（status:'streaming'
    // 激活既有第三态渲染分支），onDelta 以 ~100ms 批量节流增量拼接该消息 blocks；
    // 完成后用编排器正式结果替换占位消息，失败回滚占位 + 乐观用户消息。
    const streamingEnabled = optionsRef.current.streamingEnabled === true;
    const streamingMessageId = `ai-chat-streaming:${turnId}`;
    const pendingStreamRef = {
      text: '',
      thinking: '',
      hasContent: false,
      dirty: false,
    };
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let leadingFlushDone = false;

    const flushStreamingMessage = () => {
      flushTimer = null;
      // 流式#5：卸载后定时器回调直接短路，不再 setState。
      if (!mountedRef.current || !pendingStreamRef.dirty) {
        return;
      }
      pendingStreamRef.dirty = false;
      const nextText = pendingStreamRef.text;
      const nextThinking = pendingStreamRef.thinking;
      const nextBlocks: AIChatBlock[] = [
        ...(nextThinking.trim() ? [{ kind: 'thinking' as const, text: nextThinking }] : []),
        { kind: 'text' as const, text: nextText },
      ];
      setMessages((current) => current.map((message) => (
        message.id === streamingMessageId
          ? {
            ...message,
            text: nextText,
            blocks: nextBlocks,
          }
          : message
      )));
      setStreamVersion((current) => current + 1);
    };

    const handleStreamEvent = (event: AIChatStreamEvent) => {
      if (event.kind === 'text-delta') {
        pendingStreamRef.text += event.payload;
        pendingStreamRef.hasContent = true;
      } else if (event.kind === 'reasoning-delta') {
        pendingStreamRef.thinking += event.payload;
        pendingStreamRef.hasContent = true;
      } else {
        // status/done/error 事件不拼正文；done/error 的收口由 invoke 结果决定。
        return;
      }
      pendingStreamRef.dirty = true;
      if (flushTimer === null) {
        // 首帧上屏：首个 delta leading-edge 立即 flush，不等节流窗口；
        // 后续 delta 保持 100ms 批量拼接。
        if (!leadingFlushDone) {
          leadingFlushDone = true;
          flushStreamingMessage();
        } else {
          flushTimer = setTimeout(flushStreamingMessage, 100);
        }
      }
    };

    const streamHandle: AIChatTurnStreamHandle | undefined = streamingEnabled
      ? {
        runId: `ai-run:${turnId}`,
        onDelta: handleStreamEvent,
      }
      : undefined;

    const removeTransientMessages = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      setMessages((current) => current.filter((message) => (
        message.id !== optimisticId && message.id !== streamingMessageId
      )));
    };

    if (streamHandle) {
      setMessages((current) => [
        ...current,
        {
          id: streamingMessageId,
          sessionId: activeSession?.id ?? 'session-pending',
          role: 'assistant',
          createdAt: new Date().toISOString(),
          text: '',
          status: 'streaming',
          blocks: [{ kind: 'text', text: '' }],
        },
      ]);
      setStreamVersion((current) => current + 1);
    }

    try {
      const result = await optionsRef.current.onSendMessage?.(text, streamHandle);
      removeTransientMessages();
      if (result) {
        setMessages((current) => [
          ...current,
          result.userMessage,
          result.assistantMessage,
        ]);
        if (result.proposals) {
          setProposals((current) => [...current, ...result.proposals!]);
        }
        if (result.executions) {
          setExecutions((current) => [...current, ...result.executions!]);
        }
        // S2：本轮 capture 产出的候选入池（同类型同摘要去重、保留最近 10 条）；
        // 无候选的轮次不动池。
        const candidatePayloads = result.assistantMessage.blocks.flatMap(
          (block) => (block.kind === 'candidate-set' ? [block.payload as AIAssistantParsePayload] : []),
        );
        const incomingRefs = candidatePayloads.flatMap(
          (payload) => buildPendingCandidateRefs(payload, new Date().toISOString()),
        );
        if (incomingRefs.length > 0) {
          setPendingCandidates((current) => mergePendingCandidateRefs(current, incomingRefs));
        }
      }
    } catch (error) {
      removeTransientMessages();
      if (typeof overrideText !== 'string') {
        setComposerText(text);
      }
      throw error;
    } finally {
      setChatBusy(false);
    }
  }, [activeSession?.id, chatBusy, composerText]);

  const clearMessages = useCallback(async () => {
    await optionsRef.current.onClearMessages?.();
    setMessages([]);
    setProposals([]);
    setExecutions([]);
  }, []);

  const clearContext = useCallback(async () => {
    await optionsRef.current.onClearContext?.();
    setMessages((current) => current.map((message) => ({
      ...message,
      contextExcluded: true,
    })));
    // S2：清空上下文同时清空候选池——被排除候选不再进入模型上下文与沿用。
    setPendingCandidates([]);
  }, []);

  const removePendingCandidates = useCallback(
    (predicate: (ref: AIChatPendingCandidateRef) => boolean) => {
      setPendingCandidates((current) => current.filter((ref) => !predicate(ref)));
    },
    [],
  );

  const confirmProposal = useCallback(async (proposalId: string) => {
    await optionsRef.current.onConfirmProposal?.(proposalId);
  }, []);

  const rejectProposal = useCallback(async (proposalId: string) => {
    await optionsRef.current.onRejectProposal?.(proposalId);
  }, []);

  const undoExecution = useCallback(async (executionId: string) => {
    await optionsRef.current.onUndoExecution?.(executionId);
  }, []);

  const answerClarification = useCallback(async (input: AIClarificationAnswerInput) => {
    await optionsRef.current.onAnswerClarification?.(input);
  }, []);

  return {
    activeSession,
    messages,
    proposals,
    executions,
    pendingCandidates,
    removePendingCandidates,
    runtimeSettings: options.runtimeSettings,
    toolState: options.toolState,
    composerText,
    chatBusy,
    streamVersion,
    inspectorOpen,
    inspectorSelection,
    hydrate,
    setComposerText,
    sendMessage,
    clearMessages,
    clearContext,
    openInspector,
    selectTab,
    closeInspector,
    confirmProposal,
    rejectProposal,
    undoExecution,
    answerClarification,
  };
};
