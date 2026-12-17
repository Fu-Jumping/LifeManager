import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  readAIChatActiveSessionId,
  readAIChatSidebarCollapsed,
  readLastWorkbenchAIChatSessionId,
  writeAIChatActiveSessionId,
  writeAIChatSidebarCollapsed,
  writeLastWorkbenchAIChatSessionId,
} from '../../../components/AIAssistant/conversationSidebarUtils';
import type { UseAIChatControllerResult } from '../../../components/AIAssistant/useAIChatController';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import type {
  AIAssistantDefaultToolState,
  AIAssistantParseResult,
  AIActionExecution,
  AIChatSession,
  AIClarificationState,
  AIModelReasoningEffort,
  AIModelRuntimeSettings,
  AIReplyLength,
} from '../../../types/ai';
import {
  createEphemeralAIChatSessionId,
  createTransientAIChatSession,
  EMPTY_CANDIDATE_UI_META,
  normalizeChatRuntimeSettings,
  normalizeChatToolState,
  selectActiveChatSession,
  type CandidateUiMeta,
} from '../utils/aiAssistantPageHelpers';

export interface UseAIAssistantSessionLifecycleOptions {
  settingsLoaded?: boolean;
  surfaceMode?: 'workbench' | 'drawer';
  hasExplicitEntryIntent?: boolean;
  normalizedModel: string;
  defaultReplyLength?: AIReplyLength;
  effectiveActiveDate: string;
  chatTopicKeys: string[];
  chatTopicKey: string;
  chatRuntimeSettings: AIModelRuntimeSettings;
  chatToolState: AIAssistantDefaultToolState;
  chatModel: string;
  setChatModel: Dispatch<SetStateAction<string>>;
  setChatReasoningEffort: Dispatch<SetStateAction<AIModelReasoningEffort>>;
  setChatReplyLength?: Dispatch<SetStateAction<AIReplyLength>>;
  setChatToolState: Dispatch<SetStateAction<AIAssistantDefaultToolState>>;
  setActiveChatSession: Dispatch<SetStateAction<AIChatSession | null>>;
  chatSession: AIChatSession;
  setChatSessions: Dispatch<SetStateAction<AIChatSession[]>>;
  chatController: Pick<
    UseAIChatControllerResult,
    'activeSession' | 'messages' | 'chatBusy' | 'hydrate' | 'setComposerText'
  >;
  persistChatSessionPatch: (
    patch: Partial<AIChatSession>,
    options?: { baseSession?: AIChatSession | null },
  ) => Promise<AIChatSession>;
  applyChatClarifications: (nextStates: AIClarificationState[]) => void;
  startWeeklyReflectionConversation: () => Promise<void>;
  setPersistedChatExecutions: Dispatch<SetStateAction<AIActionExecution[]>>;
  setInput: Dispatch<SetStateAction<string>>;
  setParseResult: Dispatch<SetStateAction<AIAssistantParseResult | null>>;
  setCandidateUiMeta: Dispatch<SetStateAction<CandidateUiMeta>>;
}

export function useAIAssistantSessionLifecycle({
  settingsLoaded = false,
  surfaceMode = 'workbench',
  hasExplicitEntryIntent = false,
  normalizedModel,
  defaultReplyLength = 'detailed',
  effectiveActiveDate,
  chatTopicKeys,
  chatTopicKey,
  chatRuntimeSettings,
  chatToolState,
  chatModel,
  setChatModel,
  setChatReasoningEffort,
  setChatReplyLength,
  setChatToolState,
  setActiveChatSession,
  chatSession,
  setChatSessions,
  chatController,
  persistChatSessionPatch,
  applyChatClarifications,
  startWeeklyReflectionConversation,
  setPersistedChatExecutions,
  setInput,
  setParseResult,
  setCandidateUiMeta,
}: UseAIAssistantSessionLifecycleOptions) {
  const [sidebarOpen, setSidebarOpen] = useState(() => !readAIChatSidebarCollapsed());
  // 聚焦信号：快捷入口预填 / 引用回填后把焦点送回输入框。
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const hasExplicitSessionModelRef = useRef(false);
  const userSelectedModelRef = useRef(false);
  const hasExplicitSessionReplyLengthRef = useRef(false);
  const userSelectedReplyLengthRef = useRef(false);

  useEffect(() => {
    if (!settingsLoaded || !setChatReplyLength) {
      return;
    }
    if (hasExplicitSessionReplyLengthRef.current || userSelectedReplyLengthRef.current) {
      return;
    }
    setChatReplyLength(defaultReplyLength);
  }, [defaultReplyLength, setChatReplyLength, settingsLoaded]);

  useEffect(() => {
    if (!normalizedModel || hasExplicitSessionModelRef.current || userSelectedModelRef.current) {
      return;
    }
    setChatModel(normalizedModel);
    setActiveChatSession((current) => (
      current
        ? {
            ...current,
            runtimeSettings: {
              ...normalizeChatRuntimeSettings(current.runtimeSettings, chatRuntimeSettings),
              model: normalizedModel,
            },
          }
        : current
    ));
  }, [chatRuntimeSettings, normalizedModel, setActiveChatSession, setChatModel]);

  useEffect(() => {
    let cancelled = false;
    hasExplicitSessionModelRef.current = false;
    userSelectedModelRef.current = false;
    hasExplicitSessionReplyLengthRef.current = false;
    userSelectedReplyLengthRef.current = false;

    const hydrateChatState = async () => {
      try {
        const sessions = await aiChatRepository.readActiveSessions();
        // 工作台无显式带指令跳转时优先恢复最近活跃工作台会话（避免重启后被默认页 scope 盖回）；
        // 抽屉模式保持按来源 scope 严格隔离不串台。
        const lastWorkbenchSessionId =
          surfaceMode === 'workbench' && !hasExplicitEntryIntent
            ? readLastWorkbenchAIChatSessionId()
            : null;
        const lastWorkbenchSession = lastWorkbenchSessionId
          ? sessions.find((session) => session.id === lastWorkbenchSessionId && !session.archivedAt)
          : null;
        const pointerSessionId = readAIChatActiveSessionId(chatTopicKey);
        const pointerSession = pointerSessionId
          ? sessions.find((session) => session.id === pointerSessionId && !session.archivedAt)
          : null;
        const persistedSession =
          lastWorkbenchSession
          ?? pointerSession
          ?? selectActiveChatSession(sessions, chatTopicKeys)
          ?? null;
        const selectedSession = persistedSession
          ?? createTransientAIChatSession({
            topicKey: chatTopicKey,
            activeDate: effectiveActiveDate,
            runtimeSettings: chatRuntimeSettings,
            toolState: chatToolState,
          });
        const [messages, proposals, executions] = await Promise.all([
          aiChatRepository.readMessages(selectedSession.id),
          aiChatRepository.readProposals(selectedSession.id),
          aiChatRepository.readExecutions(selectedSession.id),
        ]);

        if (cancelled) {
          return;
        }

        setActiveChatSession(selectedSession);
        applyChatClarifications(selectedSession.clarifications ?? []);
        const nextRuntimeSettings = normalizeChatRuntimeSettings(
          selectedSession.runtimeSettings,
          chatRuntimeSettings,
        );
        const nextToolState = normalizeChatToolState(selectedSession.toolState);
        const persistedModel = persistedSession?.runtimeSettings?.model?.trim() ?? '';
        if (persistedSession && persistedModel) {
          hasExplicitSessionModelRef.current = true;
          setChatModel(nextRuntimeSettings.model);
        } else if (settingsLoaded && normalizedModel) {
          hasExplicitSessionModelRef.current = false;
          setChatModel(normalizedModel);
        } else {
          // 设置尚未读完且无持久化会话：勿把回退默认值 gpt-4.1-mini 锁死到 chatModel。
          hasExplicitSessionModelRef.current = false;
          if (!userSelectedModelRef.current) {
            setChatModel('');
          }
        }
        setChatReasoningEffort(nextRuntimeSettings.reasoningEffort ?? 'default');
        const persistedReplyLength = persistedSession?.runtimeSettings?.replyLength;
        if (persistedSession && persistedReplyLength) {
          hasExplicitSessionReplyLengthRef.current = true;
          setChatReplyLength?.(persistedReplyLength);
        } else if (settingsLoaded) {
          hasExplicitSessionReplyLengthRef.current = false;
          setChatReplyLength?.(defaultReplyLength);
        } else {
          // 设置尚未读完且无持久化会话：等待 settingsLoaded 为 true 时再由同步 effect 应用全局默认值，避免闭包旧值覆盖。
          hasExplicitSessionReplyLengthRef.current = false;
        }
        setChatToolState(nextToolState);
        if (surfaceMode === 'workbench' && persistedSession) {
          writeLastWorkbenchAIChatSessionId(persistedSession.id);
        }
        chatController.hydrate({
          session: selectedSession,
          messages,
          proposals,
          executions,
        });
      } catch {
        if (!cancelled) {
          applyChatClarifications([]);
          chatController.hydrate({
            session: chatSession,
          });
        }
      }
    };

    void hydrateChatState();

    return () => {
      cancelled = true;
    };
  }, [chatTopicKey, effectiveActiveDate]);

  // 对话列表数据：挂载加载 + 每个回合落库后刷新（含失败回合）。
  useEffect(() => {
    if (chatController.chatBusy) {
      return;
    }
    let cancelled = false;
    aiChatRepository.readActiveSessions()
      .then((sessions) => {
        if (!cancelled) {
          setChatSessions(sessions);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setChatSessions([]);
        }
      });
    // 侧边栏#3：持久化执行记录随回合落库刷新（历史页签合并数据源）。
    aiChatRepository.readAllExecutions()
      .then((executions) => {
        if (!cancelled) {
          setPersistedChatExecutions(executions);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPersistedChatExecutions([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [chatController.chatBusy, chatTopicKey, effectiveActiveDate, setChatSessions, setPersistedChatExecutions]);

  const handleToggleSidebar = () => {
    const nextOpen = !sidebarOpen;
    setSidebarOpen(nextOpen);
    writeAIChatSidebarCollapsed(!nextOpen);
  };

  // 切换会话：历史内容整组替换；上下文注入仍跟随当前页面（计划 §2.2）。
  const handleSelectConversation = async (session: AIChatSession) => {
    if (chatController.chatBusy || session.id === chatController.activeSession?.id) {
      return;
    }

    try {
      const [messages, proposals, executions] = await Promise.all([
        aiChatRepository.readMessages(session.id),
        aiChatRepository.readProposals(session.id),
        aiChatRepository.readExecutions(session.id),
      ]);

      setActiveChatSession(session);
      applyChatClarifications(session.clarifications ?? []);
      const nextRuntimeSettings = normalizeChatRuntimeSettings(
        session.runtimeSettings,
        chatRuntimeSettings,
      );
      hasExplicitSessionModelRef.current = Boolean(session.runtimeSettings?.model?.trim());
      userSelectedModelRef.current = false;
      setChatModel(nextRuntimeSettings.model);
      setChatReasoningEffort(nextRuntimeSettings.reasoningEffort ?? 'default');
      const persistedReplyLength = session.runtimeSettings?.replyLength;
      hasExplicitSessionReplyLengthRef.current = Boolean(persistedReplyLength);
      setChatReplyLength?.(persistedReplyLength ?? defaultReplyLength);
      setChatToolState(normalizeChatToolState(session.toolState));
      chatController.hydrate({
        session,
        messages,
        proposals,
        executions,
        composerText: '',
        inspectorSelection: null,
      });
      setParseResult(null);
      setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
      writeAIChatActiveSessionId(chatTopicKey, session.id);
      if (surfaceMode === 'workbench') {
        writeLastWorkbenchAIChatSessionId(session.id);
      }
    } catch {
      // 读取失败时保持当前会话不动，避免半切换状态。
    }
  };

  const handleNewConversation = () => {
    if (chatController.chatBusy || chatController.messages.length === 0) {
      return;
    }

    const nextSession = createTransientAIChatSession({
      id: createEphemeralAIChatSessionId(chatTopicKey),
      topicKey: chatTopicKey,
      activeDate: effectiveActiveDate,
      runtimeSettings: chatRuntimeSettings,
      toolState: chatToolState,
    });
    hasExplicitSessionModelRef.current = false;
    userSelectedModelRef.current = false;
    hasExplicitSessionReplyLengthRef.current = false;
    userSelectedReplyLengthRef.current = false;
    setChatReplyLength?.(defaultReplyLength);
    if (normalizedModel) {
      setChatModel(normalizedModel);
    }
    setActiveChatSession(nextSession);
    applyChatClarifications([]);
    chatController.hydrate({
      session: nextSession,
      messages: [],
      proposals: [],
      executions: [],
      composerText: '',
      inspectorSelection: null,
    });
    setParseResult(null);
    setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    // 瞬态会话未持久化也能先记指针；首条消息落库后指针自然命中。
    writeAIChatActiveSessionId(chatTopicKey, nextSession.id);
    if (surfaceMode === 'workbench') {
      writeLastWorkbenchAIChatSessionId(nextSession.id);
    }
  };

  // 流式#1/#2 渲染收敛：传给 ComposerBar / ChatMessageList / InspectorPanel 的回调
  // 全部 useCallback 化（controller 命令方法引用经 latest-ref 保持稳定），
  // 流式 flush 与无关状态变化引发的整页重渲染不再击穿子组件 memo。
  const handleChatComposerChange = useCallback((value: string) => {
    chatController.setComposerText(value);
    setInput(value);
  }, [chatController.setComposerText, setInput]);

  const handleChatModelChange = useCallback((model: string) => {
    userSelectedModelRef.current = true;
    setChatModel(model);
    void persistChatSessionPatch({
      runtimeSettings: {
        ...chatRuntimeSettings,
        model,
      },
      toolState: chatToolState,
    });
  }, [chatRuntimeSettings, chatToolState, persistChatSessionPatch, setChatModel]);

  const handleChatReasoningEffortChange = useCallback((effort: AIModelReasoningEffort) => {
    setChatReasoningEffort(effort);
    void persistChatSessionPatch({
      runtimeSettings: {
        ...chatRuntimeSettings,
        reasoningEffort: effort,
      },
      toolState: chatToolState,
    });
  }, [chatRuntimeSettings, chatToolState, persistChatSessionPatch, setChatReasoningEffort]);

  const handleChatReplyLengthChange = useCallback((replyLength: AIReplyLength) => {
    userSelectedReplyLengthRef.current = true;
    setChatReplyLength?.(replyLength);
    void persistChatSessionPatch({
      runtimeSettings: {
        ...chatRuntimeSettings,
        replyLength,
      },
      toolState: chatToolState,
    });
  }, [chatRuntimeSettings, chatToolState, persistChatSessionPatch, setChatReplyLength]);

  const handleChatToolStateChange = useCallback((toolState: AIAssistantDefaultToolState) => {
    setChatToolState(toolState);
    void persistChatSessionPatch({
      runtimeSettings: chatRuntimeSettings,
      toolState,
    });
  }, [chatRuntimeSettings, persistChatSessionPatch, setChatToolState]);

  const handleQuickPhrase = useCallback((phrase: string) => {
    const prefillComposer = (text: string) => {
      chatController.setComposerText(text);
      setInput(text);
      // 预填后聚焦输入框，减少一次点击。
      setComposerFocusSignal((current) => current + 1);
    };
    if (phrase === '本周复盘') {
      void startWeeklyReflectionConversation();
      return;
    }
    if (phrase === '学业陪跑') {
      prefillComposer('帮我拆解学习任务：');
      return;
    }
    if (phrase === '快速记录') {
      prefillComposer('记录一下今天：');
      return;
    }
    if (phrase === '本地回看') {
      prefillComposer('我上周的任务完成得怎么样？');
      return;
    }
    prefillComposer(phrase);
  }, [chatController.setComposerText, setInput, startWeeklyReflectionConversation]);

  /** 引用用户消息回填输入框并聚焦（不自动发送，保留编辑余地）。 */
  const handleEditUserMessage = useCallback((text: string) => {
    chatController.setComposerText(text);
    setInput(text);
    setComposerFocusSignal((current) => current + 1);
  }, [chatController.setComposerText, setInput]);

  return {
    sidebarOpen,
    composerFocusSignal,
    handleToggleSidebar,
    handleSelectConversation,
    handleNewConversation,
    handleChatComposerChange,
    handleChatModelChange,
    handleChatReasoningEffortChange,
    handleChatReplyLengthChange,
    handleChatToolStateChange,
    handleQuickPhrase,
    handleEditUserMessage,
  };
}
