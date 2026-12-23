import { useCallback, useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import type {
  AIAssistantDefaultToolState,
  AIActionExecution,
  AIChatBlock,
  AIChatMessage,
  AIChatMessageQuickMode,
  AIChatSession,
  AIModelRuntimeSettings,
} from '../../types/ai';
import type { AIChatStreamEvent } from '../../types/aiStream';
import { aiClientService } from '../../services/aiClient';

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
 * 计数器集中在控制器文件导出：组件文件受 react-refresh 单组件导出约束。
 */
export const aiAssistantRenderCounters = {
  chatMessageItem: 0,
  inspectorPanel: 0,
  composerBar: 0,
};

/** 流式思考增量软上限：异常服务商无限吐思考时防撑爆渲染层。 */
export const THINKING_STREAM_CAP = 20000;

export interface StreamDeltaSnapshot {
  text: string;
  thinking: string;
  statusText: string;
  blocks: AIChatBlock[];
}

export interface StreamDeltaPump {
  handleEvent: (event: AIChatStreamEvent) => void;
  getSnapshot: () => StreamDeltaSnapshot;
  clearTimer: () => void;
}

/**
 * 共享流式增量泵（leading-edge 首帧上屏 + 100ms 节流合并 + reset/replace-final-reply 立即刷新）。
 * 供 useAgentTurnRunner（run + resume）与 useAIChatController 共用，零重复实现。
 */
export const createStreamDeltaPump = (params: {
  shouldIgnore: () => boolean;
  onFlush: (snapshot: StreamDeltaSnapshot) => void;
  initialText?: string;
  initialThinking?: string;
  initialStatusText?: string;
}): StreamDeltaPump => {
  const state = {
    text: params.initialText ?? '',
    thinking: params.initialThinking ?? '',
    statusText: params.initialStatusText ?? '',
    dirty: false,
  };
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let leadingFlushDone = false;

  const clearTimer = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const buildSnapshot = (): StreamDeltaSnapshot => {
    const nextBlocks: AIChatBlock[] = [
      ...(state.thinking.trim() ? [{ kind: 'thinking' as const, text: state.thinking }] : []),
      { kind: 'text' as const, text: state.text },
    ];
    return {
      text: state.text,
      thinking: state.thinking,
      statusText: state.statusText,
      blocks: nextBlocks,
    };
  };

  const flush = () => {
    flushTimer = null;
    if (params.shouldIgnore() || !state.dirty) {
      return;
    }
    state.dirty = false;
    params.onFlush(buildSnapshot());
  };

  const handleEvent = (event: AIChatStreamEvent) => {
    if (params.shouldIgnore()) {
      return;
    }
    if (event.kind === 'text-delta') {
      state.text += event.payload;
    } else if (event.kind === 'reasoning-delta') {
      state.thinking = (state.thinking + event.payload).slice(0, THINKING_STREAM_CAP);
    } else if (event.kind === 'status') {
      state.statusText = event.payload;
    } else if (event.kind === 'reset') {
      clearTimer();
      state.text = '';
      state.thinking = '';
      state.dirty = true;
      flush();
      return;
    } else if (event.kind === 'replace-final-reply') {
      clearTimer();
      state.text = event.payload;
      leadingFlushDone = event.payload.length > 0;
      state.dirty = true;
      flush();
      return;
    } else {
      return;
    }
    state.dirty = true;
    if (flushTimer === null) {
      if (!leadingFlushDone) {
        leadingFlushDone = true;
        flush();
      } else {
        flushTimer = setTimeout(flush, 100);
      }
    }
  };

  return {
    handleEvent,
    getSnapshot: buildSnapshot,
    clearTimer,
  };
};

/** 优先直接调用 window.electronAPI.aiCancelRun（强类型 ElectronAPI，无强转），缺失时回退 aiClientService.cancelRun。 */
export const invokeCancelRun = (runId: string): Promise<boolean> => {
  const normalized = runId.trim();
  if (!normalized) {
    return Promise.resolve(false);
  }
  if (typeof window !== 'undefined' && typeof window.electronAPI?.aiCancelRun === 'function') {
    return window.electronAPI.aiCancelRun(normalized).catch(() => false);
  }
  return aiClientService.cancelRun(normalized);
};

/** 回合句柄：控制器为每次请求生成唯一 runId、预指定 assistantMessageId 与取消探测；流式开启时附带 onDelta。 */
export interface AIChatTurnStreamHandle {
  runId: string;
  assistantMessageId: string;
  isCancelled: () => boolean;
  onDelta?: (event: AIChatStreamEvent) => void;
}

export interface AIChatCancelledTurnPayload {
  runId: string;
  userMessage: AIChatMessage;
  assistantMessage: AIChatMessage;
  session: AIChatSession | null;
}

interface ActiveChatRunState {
  runId: string;
  generation: number;
  optimisticId: string;
  assistantMessageId: string;
  session: AIChatSession | null;
  cancelled: boolean;
  settled: boolean;
  clearFlushTimer: () => void;
  buildCancelledMessages: () => {
    userMessage: AIChatMessage;
    assistantMessage: AIChatMessage;
  };
}

/** 单轮发送附加选项：显式快捷模式标记及是否包含用户补充内容。 */
export interface AIChatSendMessageOptions {
  quickMode?: AIChatMessageQuickMode | null;
  hasUserSupplement?: boolean;
}

export interface UseAIChatControllerOptions {
  initialSession?: AIChatSession | null;
  initialMessages?: AIChatMessage[];
  initialExecutions?: AIActionExecution[];
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  streamingEnabled?: boolean;
  defaultInspectorOpen?: boolean;
  onSendMessage?: (
    text: string,
    stream?: AIChatTurnStreamHandle,
    sendOptions?: AIChatSendMessageOptions,
  ) => Promise<{
    userMessage: AIChatMessage;
    assistantMessage: AIChatMessage;
    executions?: AIActionExecution[];
    cancelled?: boolean;
  } | void>;
  onCancelTurn?: (settled: AIChatCancelledTurnPayload) => Promise<void> | void;
  onClearMessages?: () => Promise<void>;
  onClearContext?: () => Promise<void>;
  onUndoExecution?: (executionId: string) => Promise<void>;
  onAnswerClarification?: (input: AIClarificationAnswerInput) => Promise<void>;
}

export interface AIChatHydrationInput {
  session?: AIChatSession | null;
  messages?: AIChatMessage[];
  executions?: AIActionExecution[];
  composerText?: string;
  inspectorOpen?: boolean;
  inspectorSelection?: AIInspectorSelection | null;
}

export interface UseAIChatControllerResult {
  activeSession: AIChatSession | null;
  messages: AIChatMessage[];
  executions: AIActionExecution[];
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  composerText: string;
  chatBusy: boolean;
  streamVersion: number;
  inspectorOpen: boolean;
  inspectorSelection: AIInspectorSelection | null;
  hydrate: (input: AIChatHydrationInput) => void;
  upsertExecution: (execution: AIActionExecution) => void;
  patchMessage: (
    messageId: string,
    updater: (message: AIChatMessage) => AIChatMessage,
  ) => void;
  setComposerText: (value: string) => void;
  sendMessage: (
    overrideText?: string,
    sendOptions?: AIChatSendMessageOptions,
  ) => Promise<void>;
  cancelTurn: () => void;
  clearMessages: () => Promise<void>;
  clearContext: () => Promise<void>;
  openInspector: (selection: AIInspectorSelection) => void;
  selectTab: (tab: AIInspectorTab) => void;
  closeInspector: () => void;
  undoExecution: (executionId: string) => Promise<void>;
  answerClarification: (input: AIClarificationAnswerInput) => Promise<void>;
}

interface ChatControllerState {
  activeSession: AIChatSession | null;
  messages: AIChatMessage[];
  executions: AIActionExecution[];
  composerText: string;
  chatBusy: boolean;
  streamVersion: number;
  inspectorOpen: boolean;
  inspectorSelection: AIInspectorSelection | null;
}

type ChatControllerAction =
  | { type: 'HYDRATE'; input: AIChatHydrationInput }
  | { type: 'SET_COMPOSER_TEXT'; value: string }
  | { type: 'SET_BUSY'; busy: boolean }
  | { type: 'UPSERT_EXECUTION'; execution: AIActionExecution }
  | { type: 'PATCH_MESSAGE'; messageId: string; updater: (message: AIChatMessage) => AIChatMessage }
  | { type: 'APPEND_MESSAGES'; messages: AIChatMessage[]; bumpStream?: boolean }
  | { type: 'STREAM_PATCH'; assistantMessageId: string; snapshot: StreamDeltaSnapshot }
  | {
      type: 'SETTLE_RUN';
      removeIds: readonly string[];
      appendMessages: AIChatMessage[];
      appendExecutions?: AIActionExecution[];
      bumpStream?: boolean;
      clearBusy?: boolean;
    }
  | { type: 'REMOVE_TRANSIENT'; removeIds: readonly string[]; restoreComposerText?: string }
  | { type: 'OPEN_INSPECTOR'; selection: AIInspectorSelection }
  | { type: 'SELECT_TAB'; tab: AIInspectorTab }
  | { type: 'CLOSE_INSPECTOR' }
  | { type: 'CLEAR_MESSAGES' }
  | { type: 'MARK_CONTEXT_EXCLUDED' };

const chatControllerReducer = (
  state: ChatControllerState,
  action: ChatControllerAction,
): ChatControllerState => {
  switch (action.type) {
    case 'HYDRATE':
      return {
        ...state,
        activeSession: 'session' in action.input ? (action.input.session ?? null) : state.activeSession,
        messages: action.input.messages ?? state.messages,
        executions: action.input.executions ?? state.executions,
        composerText: typeof action.input.composerText === 'string'
          ? action.input.composerText
          : state.composerText,
        inspectorOpen: typeof action.input.inspectorOpen === 'boolean'
          ? action.input.inspectorOpen
          : state.inspectorOpen,
        inspectorSelection: 'inspectorSelection' in action.input
          ? (action.input.inspectorSelection ?? null)
          : state.inspectorSelection,
      };
    case 'SET_COMPOSER_TEXT':
      return state.composerText === action.value
        ? state
        : { ...state, composerText: action.value };
    case 'SET_BUSY':
      return state.chatBusy === action.busy ? state : { ...state, chatBusy: action.busy };
    case 'UPSERT_EXECUTION':
      return {
        ...state,
        executions: state.executions.some((item) => item.id === action.execution.id)
          ? state.executions.map((item) => (item.id === action.execution.id ? action.execution : item))
          : [...state.executions, action.execution],
      };
    case 'PATCH_MESSAGE':
      return {
        ...state,
        messages: state.messages.map((item) =>
          (item.id === action.messageId ? action.updater(item) : item)),
      };
    case 'APPEND_MESSAGES':
      return {
        ...state,
        messages: [...state.messages, ...action.messages],
        streamVersion: action.bumpStream ? state.streamVersion + 1 : state.streamVersion,
      };
    case 'STREAM_PATCH':
      return {
        ...state,
        messages: state.messages.map((message) =>
          (message.id === action.assistantMessageId
            ? {
                ...message,
                text: action.snapshot.text,
                blocks: action.snapshot.blocks,
                streamStatus: action.snapshot.statusText || undefined,
              }
            : message)),
        streamVersion: state.streamVersion + 1,
      };
    case 'SETTLE_RUN': {
      const removeSet = new Set(action.removeIds);
      return {
        ...state,
        messages: [
          ...state.messages.filter((message) => !removeSet.has(message.id)),
          ...action.appendMessages,
        ],
        executions: action.appendExecutions && action.appendExecutions.length > 0
          ? [...state.executions, ...action.appendExecutions]
          : state.executions,
        streamVersion: action.bumpStream ? state.streamVersion + 1 : state.streamVersion,
        chatBusy: action.clearBusy ? false : state.chatBusy,
      };
    }
    case 'REMOVE_TRANSIENT': {
      const removeSet = new Set(action.removeIds);
      return {
        ...state,
        messages: state.messages.filter((message) => !removeSet.has(message.id)),
        composerText: typeof action.restoreComposerText === 'string'
          ? action.restoreComposerText
          : state.composerText,
      };
    }
    case 'OPEN_INSPECTOR':
      return {
        ...state,
        inspectorSelection: { ...state.inspectorSelection, ...action.selection },
        inspectorOpen: true,
      };
    case 'SELECT_TAB':
      return {
        ...state,
        inspectorSelection: { tab: action.tab },
        inspectorOpen: true,
      };
    case 'CLOSE_INSPECTOR':
      return state.inspectorOpen ? { ...state, inspectorOpen: false } : state;
    case 'CLEAR_MESSAGES':
      return { ...state, messages: [], executions: [] };
    case 'MARK_CONTEXT_EXCLUDED':
      return {
        ...state,
        messages: state.messages.map((message) => ({ ...message, contextExcluded: true })),
      };
  }
};

export const useAIChatController = (
  options: UseAIChatControllerOptions,
): UseAIChatControllerResult => {
  const [state, dispatch] = useReducer(chatControllerReducer, options, (init) => ({
    activeSession: init.initialSession ?? null,
    messages: init.initialMessages ?? [],
    executions: init.initialExecutions ?? [],
    composerText: '',
    chatBusy: false,
    streamVersion: 0,
    inspectorOpen: init.defaultInspectorOpen ?? true,
    inspectorSelection: null,
  }));

  const runtimeRef = useRef<{
    mounted: boolean;
    runGeneration: number;
    activeRun: ActiveChatRunState | null;
    chatBusy: boolean;
    clearingContext: boolean;
  }>({
    mounted: true,
    runGeneration: 0,
    activeRun: null,
    chatBusy: false,
    clearingContext: false,
  });

  const latestRef = useRef({
    options,
    activeSession: state.activeSession,
    composerText: state.composerText,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      options,
      activeSession: state.activeSession,
      composerText: state.composerText,
    };
  });

  useEffect(() => {
    const rt = runtimeRef.current;
    rt.mounted = true;
    return () => {
      rt.mounted = false;
      rt.activeRun?.clearFlushTimer();
    };
  }, []);

  const hydrate = useCallback((input: AIChatHydrationInput) => {
    dispatch({ type: 'HYDRATE', input });
  }, []);

  const setComposerText = useCallback((value: string) => {
    dispatch({ type: 'SET_COMPOSER_TEXT', value });
  }, []);

  const upsertExecution = useCallback((execution: AIActionExecution) => {
    dispatch({ type: 'UPSERT_EXECUTION', execution });
  }, []);

  const patchMessage = useCallback((
    messageId: string,
    updater: (message: AIChatMessage) => AIChatMessage,
  ) => {
    dispatch({ type: 'PATCH_MESSAGE', messageId, updater });
  }, []);

  const openInspector = useCallback((selection: AIInspectorSelection) => {
    dispatch({ type: 'OPEN_INSPECTOR', selection });
  }, []);

  const selectTab = useCallback((tab: AIInspectorTab) => {
    dispatch({ type: 'SELECT_TAB', tab });
  }, []);

  const closeInspector = useCallback(() => {
    dispatch({ type: 'CLOSE_INSPECTOR' });
  }, []);

  const sendMessage = useCallback(async (
    overrideText?: string,
    sendOptions?: AIChatSendMessageOptions,
  ) => {
    const rt = runtimeRef.current;
    const { options: currentOptions, activeSession, composerText } = latestRef.current;
    const text = (typeof overrideText === 'string' ? overrideText : composerText).trim();
    if (!text || rt.chatBusy || rt.activeRun) {
      return;
    }

    rt.chatBusy = true;
    dispatch({ type: 'SET_BUSY', busy: true });

    const turnId = `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const runId = `ai-run:${turnId}`;
    const generation = rt.runGeneration + 1;
    rt.runGeneration = generation;
    const optimisticId = `ai-chat-optimistic:${turnId}`;
    const canonicalUserId = `ai-chat-user:${turnId}`;
    const assistantMessageId = `ai-chat:${turnId}`;
    const sessionSnapshot = activeSession;
    const sessionId = sessionSnapshot?.id ?? 'session-pending';
    const userCreatedAt = new Date().toISOString();
    const activeQuickModeMeta = sendOptions?.quickMode ?? undefined;
    const streamingEnabled = currentOptions.streamingEnabled === true;

    const optimisticMessage: AIChatMessage = {
      id: optimisticId,
      sessionId,
      role: 'user',
      createdAt: userCreatedAt,
      text,
      status: 'complete',
      blocks: [{ kind: 'text', text }],
      ...(activeQuickModeMeta ? { quickMode: activeQuickModeMeta } : {}),
    };

    if (typeof overrideText !== 'string') {
      dispatch({ type: 'SET_COMPOSER_TEXT', value: '' });
    }

    const runState: ActiveChatRunState = {
      runId,
      generation,
      optimisticId,
      assistantMessageId,
      session: sessionSnapshot,
      cancelled: false,
      settled: false,
      clearFlushTimer: () => {},
      buildCancelledMessages: () => ({
        userMessage: optimisticMessage,
        assistantMessage: optimisticMessage,
      }),
    };

    const pump = createStreamDeltaPump({
      shouldIgnore: () => !rt.mounted || runState.cancelled,
      onFlush: (snapshot) => {
        dispatch({ type: 'STREAM_PATCH', assistantMessageId, snapshot });
      },
    });
    runState.clearFlushTimer = pump.clearTimer;
    runState.buildCancelledMessages = () => {
      pump.clearTimer();
      const snapshot = pump.getSnapshot();
      const hasPartialText = snapshot.text.trim().length > 0;
      const latestThinking = snapshot.thinking.trim();
      const assistantBlocks: AIChatBlock[] = [
        ...(latestThinking ? [{ kind: 'thinking' as const, text: latestThinking }] : []),
        ...(hasPartialText
          ? [
              { kind: 'text' as const, text: snapshot.text },
              { kind: 'warning' as const, warnings: ['已手动停止生成'] },
            ]
          : [{ kind: 'text' as const, text: '已手动停止本次生成。' }]),
      ];
      return {
        userMessage: {
          id: canonicalUserId,
          sessionId,
          role: 'user',
          createdAt: userCreatedAt,
          text,
          status: 'complete',
          blocks: [{ kind: 'text', text }],
          ...(activeQuickModeMeta ? { quickMode: activeQuickModeMeta } : {}),
        },
        assistantMessage: {
          id: assistantMessageId,
          sessionId,
          role: 'assistant',
          createdAt: new Date().toISOString(),
          text: hasPartialText ? snapshot.text : '已手动停止本次生成。',
          status: 'complete',
          blocks: assistantBlocks,
        },
      };
    };
    rt.activeRun = runState;

    const initialMessagesToAppend: AIChatMessage[] = [optimisticMessage];
    if (streamingEnabled) {
      initialMessagesToAppend.push({
        id: assistantMessageId,
        sessionId,
        role: 'assistant',
        createdAt: new Date().toISOString(),
        text: '',
        status: 'streaming',
        streamStatus: undefined,
        blocks: [{ kind: 'text', text: '' }],
      });
    }
    dispatch({
      type: 'APPEND_MESSAGES',
      messages: initialMessagesToAppend,
      bumpStream: streamingEnabled,
    });

    const streamHandle: AIChatTurnStreamHandle = {
      runId,
      assistantMessageId,
      isCancelled: () => runState.cancelled,
      ...(streamingEnabled ? { onDelta: pump.handleEvent } : {}),
    };

    try {
      const result = sendOptions
        ? await latestRef.current.options.onSendMessage?.(text, streamHandle, sendOptions)
        : await latestRef.current.options.onSendMessage?.(text, streamHandle);
      pump.clearTimer();
      if (runState.cancelled || rt.runGeneration !== generation) {
        return;
      }
      runState.settled = true;
      if (!rt.mounted) {
        return;
      }
      if (result) {
        const normalizedAssistantMessage: AIChatMessage = (
          result.cancelled
          && result.assistantMessage.blocks.length === 0
          && !(result.assistantMessage.text ?? '').trim()
        )
          ? {
              ...result.assistantMessage,
              text: '本次生成已取消。',
              blocks: [
                { kind: 'text', text: '本次生成已取消。' },
                { kind: 'warning', warnings: ['回复生成已取消'] },
              ],
            }
          : result.assistantMessage;
        dispatch({
          type: 'SETTLE_RUN',
          removeIds: [optimisticId, assistantMessageId],
          appendMessages: [result.userMessage, normalizedAssistantMessage],
          ...(!result.cancelled && result.executions ? { appendExecutions: result.executions } : {}),
        });
      } else {
        dispatch({ type: 'REMOVE_TRANSIENT', removeIds: [optimisticId, assistantMessageId] });
      }
    } catch (error) {
      if (runState.cancelled || rt.runGeneration !== generation) {
        return;
      }
      runState.settled = true;
      if (!rt.mounted) {
        return;
      }
      dispatch({
        type: 'REMOVE_TRANSIENT',
        removeIds: [optimisticId, assistantMessageId],
        ...(typeof overrideText !== 'string' ? { restoreComposerText: text } : {}),
      });
      throw error;
    } finally {
      pump.clearTimer();
      if (rt.activeRun === runState) {
        rt.activeRun = null;
        rt.chatBusy = false;
        if (rt.mounted) {
          dispatch({ type: 'SET_BUSY', busy: false });
        }
      }
    }
  }, []);

  const cancelTurn = useCallback(() => {
    const rt = runtimeRef.current;
    const runState = rt.activeRun;
    if (!runState || runState.cancelled || runState.settled) {
      return;
    }

    runState.cancelled = true;
    runState.settled = true;
    rt.activeRun = null;
    runState.clearFlushTimer();

    void invokeCancelRun(runState.runId);

    const settled = runState.buildCancelledMessages();
    rt.chatBusy = false;
    dispatch({
      type: 'SETTLE_RUN',
      removeIds: [runState.optimisticId, runState.assistantMessageId],
      appendMessages: [settled.userMessage, settled.assistantMessage],
      bumpStream: true,
      clearBusy: true,
    });

    void Promise.resolve(
      latestRef.current.options.onCancelTurn?.({
        runId: runState.runId,
        userMessage: settled.userMessage,
        assistantMessage: settled.assistantMessage,
        session: runState.session,
      }),
    ).catch(() => undefined);
  }, []);

  const clearMessages = useCallback(async () => {
    await latestRef.current.options.onClearMessages?.();
    dispatch({ type: 'CLEAR_MESSAGES' });
  }, []);

  const clearContext = useCallback(async () => {
    const rt = runtimeRef.current;
    if (rt.chatBusy || rt.activeRun || rt.clearingContext) {
      return;
    }
    rt.clearingContext = true;
    try {
      await latestRef.current.options.onClearContext?.();
      dispatch({ type: 'MARK_CONTEXT_EXCLUDED' });
    } finally {
      rt.clearingContext = false;
    }
  }, []);

  const undoExecution = useCallback(async (executionId: string) => {
    await latestRef.current.options.onUndoExecution?.(executionId);
  }, []);

  const answerClarification = useCallback(async (input: AIClarificationAnswerInput) => {
    await latestRef.current.options.onAnswerClarification?.(input);
  }, []);

  return {
    activeSession: state.activeSession,
    messages: state.messages,
    executions: state.executions,
    runtimeSettings: options.runtimeSettings,
    toolState: options.toolState,
    composerText: state.composerText,
    chatBusy: state.chatBusy,
    streamVersion: state.streamVersion,
    inspectorOpen: state.inspectorOpen,
    inspectorSelection: state.inspectorSelection,
    hydrate,
    upsertExecution,
    patchMessage,
    setComposerText,
    sendMessage,
    cancelTurn,
    clearMessages,
    clearContext,
    openInspector,
    selectTab,
    closeInspector,
    undoExecution,
    answerClarification,
  };
};
