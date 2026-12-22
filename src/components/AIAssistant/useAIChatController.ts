import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  AIAssistantDefaultToolState,
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
  AIChatMessageQuickMode,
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
import { aiClientService } from '../../services/aiClient';
import type { AIRouteId } from '../../services/aiIntentRouting';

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

/** 流式思考增量软上限：异常服务商无限吐思考时防撑爆渲染层；
 * 终态以编排器 8000 字符截断收口（toThinkingBlock），此处只保实时展示不失控。 */
const THINKING_STREAM_CAP = 20000;

/** 回合句柄：控制器为每次请求生成唯一 runId、预指定 assistantMessageId 与取消探测；流式开启时附带 onDelta。 */
export interface AIChatTurnStreamHandle {
  runId: string;
  /** 正式 assistant 消息 id：流式占位消息与编排器正式结果共用，收口时原地替换不重挂载。 */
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
  initialProposals?: AIActionProposal[];
  initialExecutions?: AIActionExecution[];
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  /** 全局设置里的流式开关：开启时发送走「占位消息 + delta 增量拼接」路径。 */
  streamingEnabled?: boolean;
  defaultInspectorOpen?: boolean;
  onSendMessage?: (
    text: string,
    stream?: AIChatTurnStreamHandle,
    sendOptions?: AIChatSendMessageOptions,
  ) => Promise<{
    userMessage: AIChatMessage;
    assistantMessage: AIChatMessage;
    proposals?: AIActionProposal[];
    executions?: AIActionExecution[];
    routeId?: AIRouteId;
    cancelled?: boolean;
  } | void>;
  onCancelTurn?: (settled: AIChatCancelledTurnPayload) => Promise<void> | void;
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
  lastRouteId?: AIRouteId | null;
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
  /** 上一轮命中的路由 id 运行态（第 4 批 M5）：随 hydrate 恢复，清上下文与新会话归零。 */
  lastRouteId: AIRouteId | null;
  setLastRouteId: (routeId: AIRouteId | null) => void;
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  composerText: string;
  chatBusy: boolean;
  /** 流式增量版本号：随 delta 批次递增，供滚动跟随信号（scrollSignal）同源触发。 */
  streamVersion: number;
  inspectorOpen: boolean;
  inspectorSelection: AIInspectorSelection | null;
  hydrate: (input: AIChatHydrationInput) => void;
  patchProposal: (
    proposalId: string,
    updater: (proposal: AIActionProposal) => AIActionProposal,
  ) => void;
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
  // 设计稿（87_534）工作台默认展开；抽屉模式可通过 defaultInspectorOpen 收起以免遮挡输入栏。
  const [inspectorOpen, setInspectorOpen] = useState(() => options.defaultInspectorOpen ?? true);
  const [inspectorSelection, setInspectorSelection] =
    useState<AIInspectorSelection | null>(null);
  // 会话级候选池内存态（S2）：source of truth 在 controller；会话实体上的
  // lastPendingCandidates 只是恢复快照。切换会话/新会话重置为该会话快照，
  // 清空上下文整池清空（与上下文水位同语义：被排除候选不再沿用）。
  const [pendingCandidates, setPendingCandidates] = useState<AIChatPendingCandidateRef[]>(
    options.initialSession?.lastPendingCandidates ?? [],
  );
  // M5 多轮路由运行态：source of truth 在 controller，会话实体上的 lastRouteId 只是恢复快照。
  const [lastRouteId, setLastRouteId] = useState<AIRouteId | null>(
    options.initialSession?.lastRouteId ?? null,
  );

  const runGenerationRef = useRef(0);
  const activeRunRef = useRef<ActiveChatRunState | null>(null);
  const chatBusyRef = useRef(false);
  const clearingContextRef = useRef(false);

  // 挂载态（流式#5）：flush 定时器回调与轮次收口在卸载后不再触发 setState。
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeRunRef.current?.clearFlushTimer();
    };
  }, []);

  // 流式#1 渲染收敛：命令回调经 latest-ref 读取 options，方法引用跨渲染稳定，
  // 页面侧以这些方法为依赖的 useCallback 不会被 options 字面量逐渲染重建击穿。
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  const hydrate = useCallback((input: AIChatHydrationInput) => {
    if ('session' in input) {
      setActiveSession(input.session ?? null);
      // S2：会话切换/恢复时候选池重置为目标会话快照（旧数据缺省空池）。
      setPendingCandidates(input.session?.lastPendingCandidates ?? []);
      setLastRouteId(input.session?.lastRouteId ?? null);
    }
    if ('lastRouteId' in input) {
      setLastRouteId(input.lastRouteId ?? null);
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

  const patchProposal = useCallback((
    proposalId: string,
    updater: (proposal: AIActionProposal) => AIActionProposal,
  ) => {
    setProposals((current) =>
      current.map((item) => (item.id === proposalId ? updater(item) : item)));
  }, []);

  const upsertExecution = useCallback((execution: AIActionExecution) => {
    setExecutions((current) => (
      current.some((item) => item.id === execution.id)
        ? current.map((item) => (item.id === execution.id ? execution : item))
        : [...current, execution]
    ));
  }, []);

  const patchMessage = useCallback((
    messageId: string,
    updater: (message: AIChatMessage) => AIChatMessage,
  ) => {
    setMessages((current) =>
      current.map((item) => (item.id === messageId ? updater(item) : item)));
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

  const sendMessage = useCallback(async (
    overrideText?: string,
    sendOptions?: AIChatSendMessageOptions,
  ) => {
    const text = (typeof overrideText === 'string' ? overrideText : composerText).trim();
    if (!text || chatBusyRef.current || activeRunRef.current) {
      return;
    }

    // 同步加锁，拦截同一帧内的连击/回车重入。
    chatBusyRef.current = true;
    setChatBusy(true);

    // 乐观上屏（2026-10-12 主流智能体第二轮）：发送瞬间用户气泡进流、输入框立即清空，
    // 完成后用编排器返回的正式消息替换乐观消息；抛错时回滚并还原输入内容。
    const turnId = `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const runId = `ai-run:${turnId}`;
    const generation = runGenerationRef.current + 1;
    runGenerationRef.current = generation;
    const optimisticId = `ai-chat-optimistic:${turnId}`;
    const canonicalUserId = `ai-chat-user:${turnId}`;
    const sessionSnapshot = activeSession;
    const sessionId = sessionSnapshot?.id ?? 'session-pending';
    const userCreatedAt = new Date().toISOString();
    const activeQuickModeMeta = sendOptions?.quickMode ?? undefined;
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

    setMessages((current) => [...current, optimisticMessage]);
    if (typeof overrideText !== 'string') {
      setComposerText('');
    }

    // 流式路径（真流式，非打字机模拟）：占位 assistant 消息即时进流（status:'streaming'
    // 激活既有第三态渲染分支），onDelta 以 ~100ms 批量节流增量拼接该消息 blocks；
    // 完成后用编排器正式结果原地替换占位消息，失败回滚占位 + 乐观用户消息。
    // 占位消息与正式 assistant 消息共用同一 id（assistantMessageId 预指定）：
    // 收口时 React 按 key 调和保留组件实例，「工作过程」时间线的展开/收起状态不丢。
    const streamingEnabled = optionsRef.current.streamingEnabled === true;
    const assistantMessageId = `ai-chat:${turnId}`;
    const pendingStreamRef = {
      text: '',
      thinking: '',
      statusText: '',
      dirty: false,
    };
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let leadingFlushDone = false;

    const clearFlushTimer = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
    };

    const runState: ActiveChatRunState = {
      runId,
      generation,
      optimisticId,
      assistantMessageId,
      session: sessionSnapshot,
      cancelled: false,
      settled: false,
      clearFlushTimer,
      buildCancelledMessages: () => {
        clearFlushTimer();
        const latestText = pendingStreamRef.text;
        const hasPartialText = latestText.trim().length > 0;
        const latestThinking = pendingStreamRef.thinking.trim();
        const assistantBlocks: AIChatBlock[] = [
          ...(latestThinking ? [{ kind: 'thinking' as const, text: latestThinking }] : []),
          ...(hasPartialText
            ? [
                { kind: 'text' as const, text: latestText },
                { kind: 'warning' as const, warnings: ['已手动停止生成'] },
              ]
            : [
                { kind: 'text' as const, text: '已手动停止本次生成。' },
              ]),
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
            text: hasPartialText ? latestText : '已手动停止本次生成。',
            status: 'complete',
            blocks: assistantBlocks,
          },
        };
      },
    };
    activeRunRef.current = runState;

    const flushStreamingMessage = () => {
      flushTimer = null;
      // 流式#5：卸载或已停止后定时器回调直接短路，不再 setState。
      if (!mountedRef.current || runState.cancelled || !pendingStreamRef.dirty) {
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
        message.id === assistantMessageId
          ? {
            ...message,
            text: nextText,
            blocks: nextBlocks,
            streamStatus: pendingStreamRef.statusText || undefined,
          }
          : message
      )));
      setStreamVersion((current) => current + 1);
    };

    const handleStreamEvent = (event: AIChatStreamEvent) => {
      if (runState.cancelled || !mountedRef.current) {
        return;
      }
      if (event.kind === 'text-delta') {
        pendingStreamRef.text += event.payload;
      } else if (event.kind === 'reasoning-delta') {
        // 思考累积软上限：达到上限后停止追加（slice 收口），防异常服务商撑爆渲染层。
        pendingStreamRef.thinking = (pendingStreamRef.thinking + event.payload)
          .slice(0, THINKING_STREAM_CAP);
      } else if (event.kind === 'status') {
        // 过程状态文案：随节流 flush 写入占位消息 streamStatus（空正文气泡旁弱化展示）。
        pendingStreamRef.statusText = event.payload;
      } else if (event.kind === 'reset') {
        // 主进程重试前清空渲染端累积（保留 statusText），立即 flush 让气泡回到空态。
        clearFlushTimer();
        pendingStreamRef.text = '';
        pendingStreamRef.thinking = '';
        pendingStreamRef.dirty = true;
        flushStreamingMessage();
        return;
      } else if (event.kind === 'replace-final-reply') {
        // 主进程终态对账/纠偏覆盖：清理未决节流，仅覆盖正文（保留思考块与 statusText）并立即上屏。
        clearFlushTimer();
        pendingStreamRef.text = event.payload;
        leadingFlushDone = event.payload.length > 0;
        pendingStreamRef.dirty = true;
        flushStreamingMessage();
        return;
      } else {
        // done/error 事件不拼正文；收口由 invoke 结果决定（返回值或抛错）。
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

    // 无论 streamingEnabled 为真还是假都分配 runId；非流式不传 onDelta 且不挂流式占位。
    const streamHandle: AIChatTurnStreamHandle = {
      runId,
      assistantMessageId,
      isCancelled: () => runState.cancelled,
      ...(streamingEnabled ? { onDelta: handleStreamEvent } : {}),
    };

    const removeTransientMessages = () => {
      clearFlushTimer();
      setMessages((current) => current.filter((message) => (
        message.id !== optimisticId && message.id !== assistantMessageId
      )));
    };

    if (streamingEnabled) {
      setMessages((current) => [
        ...current,
        {
          id: assistantMessageId,
          sessionId,
          role: 'assistant',
          createdAt: new Date().toISOString(),
          text: '',
          status: 'streaming',
          streamStatus: undefined,
          blocks: [{ kind: 'text', text: '' }],
        },
      ]);
      setStreamVersion((current) => current + 1);
    }

    try {
      const result = sendOptions
        ? await optionsRef.current.onSendMessage?.(text, streamHandle, sendOptions)
        : await optionsRef.current.onSendMessage?.(text, streamHandle);
      // 收口前清掉未决 flush 定时器：占位消息即将原地替换为正式消息（同一 id），
      // 迟到的 flush 只会空映射，不参与渲染。
      clearFlushTimer();
      // 若本回合已被手动停止（或已有新一轮取代），晚到结果彻底忽略。
      if (runState.cancelled || runGenerationRef.current !== generation) {
        return;
      }
      runState.settled = true;
      if (!mountedRef.current) {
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
        // 单次 setMessages 完成收口：同一回调里过滤乐观用户消息与流式占位消息，
        // 再 push 编排器正式结果。占位与正式 assistant 消息共用同一 id，React 在
        // 同一轮渲染里按 key 调和 → 组件实例保留、只更新 props，不重挂载，
        // 「工作过程」时间线的展开/收起状态因此跨收口保留（本修复的机制本质）。
        setMessages((current) => {
          const settled = current.filter((message) => (
            message.id !== optimisticId && message.id !== assistantMessageId
          ));
          return [...settled, result.userMessage, normalizedAssistantMessage];
        });
        if (!result.cancelled) {
          if (result.proposals) {
            setProposals((current) => [...current, ...result.proposals!]);
          }
          if (result.executions) {
            setExecutions((current) => [...current, ...result.executions!]);
          }
          if (result.routeId) {
            setLastRouteId(result.routeId);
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
      } else {
        // 无正式结果的轮次（页面自行管理上屏）：只清理临时消息。
        removeTransientMessages();
      }
    } catch (error) {
      if (runState.cancelled || runGenerationRef.current !== generation) {
        return;
      }
      runState.settled = true;
      if (!mountedRef.current) {
        return;
      }
      // 抛错回滚乐观消息与占位消息（页面对抛错路径只做回滚与输入还原，不追加
      // 失败消息；配置未就绪等「结果式失败」走上方 result 分支，失败消息复用
      // 同一 assistantMessageId 原地替换占位）。
      removeTransientMessages();
      if (typeof overrideText !== 'string') {
        setComposerText(text);
      }
      throw error;
    } finally {
      clearFlushTimer();
      if (activeRunRef.current === runState) {
        activeRunRef.current = null;
        chatBusyRef.current = false;
        if (mountedRef.current) {
          setChatBusy(false);
        }
      }
    }
  }, [activeSession, composerText]);

  const cancelTurn = useCallback(() => {
    const runState = activeRunRef.current;
    if (!runState || runState.cancelled || runState.settled) {
      return;
    }

    runState.cancelled = true;
    runState.settled = true;
    activeRunRef.current = null;
    runState.clearFlushTimer();

    void aiClientService.cancelRun?.(runState.runId);

    const settled = runState.buildCancelledMessages();
    setMessages((current) => {
      const remaining = current.filter((message) => (
        message.id !== runState.optimisticId && message.id !== runState.assistantMessageId
      ));
      return [...remaining, settled.userMessage, settled.assistantMessage];
    });
    setStreamVersion((current) => current + 1);
    chatBusyRef.current = false;
    setChatBusy(false);

    void Promise.resolve(
      optionsRef.current.onCancelTurn?.({
        runId: runState.runId,
        userMessage: settled.userMessage,
        assistantMessage: settled.assistantMessage,
        session: runState.session,
      }),
    ).catch(() => undefined);
  }, []);

  const clearMessages = useCallback(async () => {
    await optionsRef.current.onClearMessages?.();
    setMessages([]);
    setProposals([]);
    setExecutions([]);
  }, []);

  const clearContext = useCallback(async () => {
    if (chatBusyRef.current || activeRunRef.current || clearingContextRef.current) {
      return;
    }
    clearingContextRef.current = true;
    try {
      await optionsRef.current.onClearContext?.();
      setMessages((current) => current.map((message) => ({
        ...message,
        contextExcluded: true,
      })));
      // S2：清空上下文同时清空候选池——被排除候选不再进入模型上下文与沿用。
      setPendingCandidates([]);
      setLastRouteId(null);
    } finally {
      clearingContextRef.current = false;
    }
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
    lastRouteId,
    setLastRouteId,
    runtimeSettings: options.runtimeSettings,
    toolState: options.toolState,
    composerText,
    chatBusy,
    streamVersion,
    inspectorOpen,
    inspectorSelection,
    hydrate,
    patchProposal,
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
    confirmProposal,
    rejectProposal,
    undoExecution,
    answerClarification,
  };
};
