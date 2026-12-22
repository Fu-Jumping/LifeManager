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
import {
  isAgentRuntimeAvailable,
  listPendingAgentRuns,
} from '../../../services/aiAgentBridge';
import type { AgentPendingRunSummary } from '../../../types/aiAgent';
import {
  getQuickTaskModeById,
  getQuickTaskModeByLabel,
  type AIQuickTaskModeDefinition,
} from '../../../shared/ai/quickTaskModes';
import type { AIProviderPreset } from '../../../shared/ai/providerTypes';
import type {
  AIAssistantDefaultToolState,
  AIAssistantParseResult,
  AIActionExecution,
  AIChatMessageQuickMode,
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
  resolveSessionEffectiveModel,
  selectActiveChatSession,
  type CandidateUiMeta,
} from '../utils/aiAssistantPageHelpers';

export const AI_SURFACE_SYNC_EVENT = 'lifemanager:ai-surface-sync';

export interface UseAIAssistantSessionLifecycleOptions {
  settingsLoaded?: boolean;
  surfaceMode?: 'workbench' | 'drawer';
  isSurfaceActive?: boolean;
  entryRequestId?: string | null;
  incognito?: boolean;
  hasExplicitEntryIntent?: boolean;
  providerPreset?: AIProviderPreset;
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
  setActiveQuickMode?: Dispatch<SetStateAction<AIQuickTaskModeDefinition | null>>;
  setPersistedChatExecutions: Dispatch<SetStateAction<AIActionExecution[]>>;
  setPendingAgentRuns?: Dispatch<SetStateAction<AgentPendingRunSummary[]>>;
  onResetSessionTransientState?: () => void;
  setInput: Dispatch<SetStateAction<string>>;
  setParseResult: Dispatch<SetStateAction<AIAssistantParseResult | null>>;
  setCandidateUiMeta: Dispatch<SetStateAction<CandidateUiMeta>>;
}

export function useAIAssistantSessionLifecycle({
  settingsLoaded = false,
  surfaceMode = 'workbench',
  isSurfaceActive = true,
  entryRequestId = null,
  incognito = false,
  hasExplicitEntryIntent = false,
  providerPreset,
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
  setActiveQuickMode,
  setPersistedChatExecutions,
  setPendingAgentRuns,
  onResetSessionTransientState,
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
  const prevGlobalModelRef = useRef(normalizedModel);
  const prevProviderPresetRef = useRef(providerPreset);
  const prevSettingsLoadedRef = useRef(settingsLoaded);
  const settingsLoadedRef = useRef(settingsLoaded);
  const normalizedModelRef = useRef(normalizedModel);
  const providerPresetRef = useRef(providerPreset);
  const chatBusyRef = useRef(chatController.chatBusy);
  const incognitoRef = useRef(incognito);
  const activeSessionRef = useRef(chatController.activeSession);
  const chatSessionRef = useRef(chatSession);
  const messagesRef = useRef(chatController.messages);
  const surfaceModeRef = useRef(surfaceMode);
  const isSurfaceActiveRef = useRef(isSurfaceActive);
  const sessionLoadSeqRef = useRef(0);
  const chatRuntimeSettingsRef = useRef(chatRuntimeSettings);
  const chatToolStateRef = useRef(chatToolState);
  const hasExplicitEntryIntentRef = useRef(hasExplicitEntryIntent);
  const chatTopicKeyRef = useRef(chatTopicKey);
  const chatTopicKeysRef = useRef(chatTopicKeys);
  const setPendingAgentRunsRef = useRef(setPendingAgentRuns);
  const onResetSessionTransientStateRef = useRef(onResetSessionTransientState);
  const surfaceActivationMountedRef = useRef(false);
  const lastHydratedKeyRef = useRef(`${chatTopicKey}::${effectiveActiveDate}`);
  const prevSurfaceTriggerRef = useRef({ surfaceMode, entryRequestId });
  const hydrateChatRef = useRef(chatController.hydrate);

  useEffect(() => {
    settingsLoadedRef.current = settingsLoaded;
    normalizedModelRef.current = normalizedModel;
    providerPresetRef.current = providerPreset;
    chatBusyRef.current = chatController.chatBusy;
    incognitoRef.current = incognito;
    activeSessionRef.current = chatController.activeSession;
    chatSessionRef.current = chatSession;
    messagesRef.current = chatController.messages;
    surfaceModeRef.current = surfaceMode;
    isSurfaceActiveRef.current = isSurfaceActive;
    chatRuntimeSettingsRef.current = chatRuntimeSettings;
    chatToolStateRef.current = chatToolState;
    hasExplicitEntryIntentRef.current = hasExplicitEntryIntent;
    chatTopicKeyRef.current = chatTopicKey;
    chatTopicKeysRef.current = chatTopicKeys;
    setPendingAgentRunsRef.current = setPendingAgentRuns;
    onResetSessionTransientStateRef.current = onResetSessionTransientState;
    hydrateChatRef.current = chatController.hydrate;
  });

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
    const prevGlobalModel = prevGlobalModelRef.current;
    const prevProviderPreset = prevProviderPresetRef.current;
    const prevSettingsLoaded = prevSettingsLoadedRef.current;
    prevGlobalModelRef.current = normalizedModel;
    prevProviderPresetRef.current = providerPreset;
    prevSettingsLoadedRef.current = settingsLoaded;

    if (!normalizedModel) {
      return;
    }

    const globalModelChanged = Boolean(prevGlobalModel && prevGlobalModel !== normalizedModel);
    const globalProviderChanged = Boolean(
      prevProviderPreset
      && providerPreset
      && prevProviderPreset !== providerPreset,
    );
    const settingsJustLoaded = settingsLoaded && !prevSettingsLoaded;

    const currentSession = activeSessionRef.current ?? chatSessionRef.current;
    const currentMessages = messagesRef.current;

    let shouldSyncGlobalModel = !hasExplicitSessionModelRef.current && !userSelectedModelRef.current;
    if (!shouldSyncGlobalModel && (globalModelChanged || globalProviderChanged || settingsJustLoaded)) {
      const assistantMessages = currentMessages.filter((message) => message.role === 'assistant');
      const lastAssistantMessage = assistantMessages[assistantMessages.length - 1];
      const isFailedSession = lastAssistantMessage?.status === 'failed';
      const isCrossProvider = Boolean(
        globalProviderChanged
        || (
          settingsLoaded
          && providerPreset
          && currentSession?.runtimeSettings?.providerPreset
          && currentSession.runtimeSettings.providerPreset !== providerPreset
        ),
      );
      if (isCrossProvider || isFailedSession) {
        shouldSyncGlobalModel = true;
      } else if (!userSelectedModelRef.current) {
        const resolved = resolveSessionEffectiveModel({
          session: currentSession,
          messages: currentMessages,
          globalModel: normalizedModel,
          globalProviderPreset: settingsLoaded ? providerPreset : undefined,
        });
        shouldSyncGlobalModel = !resolved.isExplicitOverride;
      }
    }

    if (!shouldSyncGlobalModel) {
      return;
    }

    hasExplicitSessionModelRef.current = false;
    userSelectedModelRef.current = false;
    setChatModel(normalizedModel);
    setActiveChatSession((current) => (
      current
        ? {
            ...current,
            runtimeSettings: {
              ...normalizeChatRuntimeSettings(current.runtimeSettings, chatRuntimeSettingsRef.current),
              model: normalizedModel,
              modelSource: 'global',
              ...(providerPreset ? { providerPreset } : {}),
            },
          }
        : current
    ));
  }, [normalizedModel, providerPreset, setActiveChatSession, setChatModel, settingsLoaded]);

  useEffect(() => {
    let cancelled = false;
    lastHydratedKeyRef.current = `${chatTopicKey}::${effectiveActiveDate}`;
    hasExplicitSessionModelRef.current = false;
    userSelectedModelRef.current = false;
    hasExplicitSessionReplyLengthRef.current = false;
    userSelectedReplyLengthRef.current = false;

    const hydrateChatState = async () => {
      const seq = ++sessionLoadSeqRef.current;
      try {
        const sessions = await aiChatRepository.readActiveSessions();
        if (cancelled || seq !== sessionLoadSeqRef.current || chatBusyRef.current) {
          return;
        }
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

        if (cancelled || seq !== sessionLoadSeqRef.current || chatBusyRef.current) {
          return;
        }

        const nextRuntimeSettings = normalizeChatRuntimeSettings(
          selectedSession.runtimeSettings,
          chatRuntimeSettingsRef.current,
        );
        const nextToolState = normalizeChatToolState(selectedSession.toolState);
        const latestSettingsLoaded = settingsLoadedRef.current;
        const latestGlobalModel = latestSettingsLoaded ? normalizedModelRef.current : '';
        const latestProviderPreset = latestSettingsLoaded ? providerPresetRef.current : undefined;
        const modelResolution = resolveSessionEffectiveModel({
          session: persistedSession,
          messages,
          globalModel: latestGlobalModel,
          globalProviderPreset: latestProviderPreset,
        });
        const resolvedSession: AIChatSession = (
          !modelResolution.isExplicitOverride
          && latestSettingsLoaded
          && modelResolution.model
          && modelResolution.model !== selectedSession.runtimeSettings?.model
        )
          ? {
              ...selectedSession,
              runtimeSettings: {
                ...nextRuntimeSettings,
                model: modelResolution.model,
                modelSource: 'global',
                ...(latestProviderPreset ? { providerPreset: latestProviderPreset } : {}),
              },
            }
          : selectedSession;

        setActiveChatSession(resolvedSession);
        applyChatClarifications(resolvedSession.clarifications ?? []);
        if (persistedSession && modelResolution.isExplicitOverride && modelResolution.model) {
          hasExplicitSessionModelRef.current = true;
          setChatModel(modelResolution.model);
        } else if (latestSettingsLoaded && (modelResolution.model || latestGlobalModel)) {
          hasExplicitSessionModelRef.current = false;
          setChatModel(modelResolution.model || latestGlobalModel);
        } else {
          // 设置尚未读完且未锁定会话模型：勿把回退默认值 gpt-4.1-mini 锁死到 chatModel。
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
        } else if (latestSettingsLoaded) {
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
          session: resolvedSession,
          messages,
          proposals,
          executions,
        });
      } catch {
        if (!cancelled && seq === sessionLoadSeqRef.current && !chatBusyRef.current) {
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

  // 双形态同步（工作台 ↔ 抽屉）：收到同步事件或形态/入口请求切换时，
  // 若当前实例非生成中且非无痕模式，完整重新拉取当前会话最新消息/提案/澄清/待审批动作。
  const syncCurrentSurfaceSession = useCallback(async () => {
    if (!isSurfaceActiveRef.current || chatBusyRef.current || incognitoRef.current) {
      return;
    }

    const seq = ++sessionLoadSeqRef.current;
    try {
      const sessions = await aiChatRepository.readActiveSessions();
      if (seq !== sessionLoadSeqRef.current || chatBusyRef.current || incognitoRef.current) {
        return;
      }
      setChatSessions(sessions);

      const currentActive = activeSessionRef.current;
      const currentInDb = currentActive?.id
        ? sessions.find((session) => session.id === currentActive.id && !session.archivedAt) ?? null
        : null;

      const lastWorkbenchSessionId =
        surfaceModeRef.current === 'workbench' && !hasExplicitEntryIntentRef.current
          ? readLastWorkbenchAIChatSessionId()
          : null;
      const lastWorkbenchSession = lastWorkbenchSessionId
        ? sessions.find((session) => session.id === lastWorkbenchSessionId && !session.archivedAt) ?? null
        : null;
      const pointerSessionId = readAIChatActiveSessionId(chatTopicKeyRef.current);
      const pointerSession = pointerSessionId
        ? sessions.find((session) => session.id === pointerSessionId && !session.archivedAt) ?? null
        : null;
      const fallbackPersistedSession =
        lastWorkbenchSession
        ?? pointerSession
        ?? selectActiveChatSession(sessions, chatTopicKeysRef.current)
        ?? null;

      const targetSession =
        currentInDb
        ?? (messagesRef.current.length === 0 ? fallbackPersistedSession : null)
        ?? currentActive;

      if (!targetSession) {
        return;
      }

      const [messages, proposals, executions, pendingRuns, allExecutions] = await Promise.all([
        aiChatRepository.readMessages(targetSession.id),
        aiChatRepository.readProposals(targetSession.id),
        aiChatRepository.readExecutions(targetSession.id),
        isAgentRuntimeAvailable()
          ? listPendingAgentRuns(targetSession.id).catch(() => [] as AgentPendingRunSummary[])
          : Promise.resolve([] as AgentPendingRunSummary[]),
        aiChatRepository.readAllExecutions().catch(() => null),
      ]);

      if (seq !== sessionLoadSeqRef.current || chatBusyRef.current || incognitoRef.current) {
        return;
      }

      setActiveChatSession(targetSession);
      applyChatClarifications(targetSession.clarifications ?? []);
      setPendingAgentRunsRef.current?.(pendingRuns);
      if (allExecutions) {
        setPersistedChatExecutions(allExecutions);
      }
      hydrateChatRef.current({
        session: targetSession,
        messages,
        proposals,
        executions,
      });
    } catch {
      // 同步拉取失败时保留当前内存会话状态，避免打断交互。
    }
  }, [
    applyChatClarifications,
    setActiveChatSession,
    setChatSessions,
    setPersistedChatExecutions,
  ]);

  useEffect(() => {
    const handleSurfaceSync = () => {
      void syncCurrentSurfaceSession();
    };
    window.addEventListener(AI_SURFACE_SYNC_EVENT, handleSurfaceSync);
    return () => {
      window.removeEventListener(AI_SURFACE_SYNC_EVENT, handleSurfaceSync);
    };
  }, [syncCurrentSurfaceSession]);

  useEffect(() => {
    const currentScopeKey = `${chatTopicKey}::${effectiveActiveDate}`;
    const prevTrigger = prevSurfaceTriggerRef.current;
    prevSurfaceTriggerRef.current = { surfaceMode, entryRequestId };

    if (!surfaceActivationMountedRef.current) {
      surfaceActivationMountedRef.current = true;
      return;
    }
    if (
      prevTrigger.surfaceMode === surfaceMode
      && prevTrigger.entryRequestId === entryRequestId
    ) {
      return;
    }
    // chatTopicKey 或 effectiveActiveDate 刚刚变化时，hydrateChatState 已完成同源拉取；
    // 仅在同 scope 下切换 surfaceMode 或重新打开带新 requestId 的抽屉时主动同步。
    if (lastHydratedKeyRef.current === currentScopeKey) {
      void syncCurrentSurfaceSession();
    }
  }, [surfaceMode, entryRequestId, chatTopicKey, effectiveActiveDate, syncCurrentSurfaceSession]);

  // 对话列表数据：挂载加载 + 每个回合落库后刷新（含失败回合）。
  useEffect(() => {
    if (chatController.chatBusy || incognito) {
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
  }, [chatController.chatBusy, chatTopicKey, effectiveActiveDate, incognito, setChatSessions, setPersistedChatExecutions]);

  const handleToggleSidebar = () => {
    const nextOpen = !sidebarOpen;
    setSidebarOpen(nextOpen);
    writeAIChatSidebarCollapsed(!nextOpen);
  };

  // 切换会话：历史内容整组替换；上下文注入仍跟随当前页面（计划 §2.2）。
  const handleSelectConversation = async (session: AIChatSession) => {
    if (chatBusyRef.current || chatController.chatBusy || session.id === chatController.activeSession?.id) {
      return;
    }

    const seq = ++sessionLoadSeqRef.current;
    try {
      const [messages, proposals, executions] = await Promise.all([
        aiChatRepository.readMessages(session.id),
        aiChatRepository.readProposals(session.id),
        aiChatRepository.readExecutions(session.id),
      ]);

      if (seq !== sessionLoadSeqRef.current || chatBusyRef.current) {
        return;
      }

      const nextRuntimeSettings = normalizeChatRuntimeSettings(
        session.runtimeSettings,
        chatRuntimeSettingsRef.current,
      );
      const latestSettingsLoaded = settingsLoadedRef.current;
      const latestGlobalModel = latestSettingsLoaded ? normalizedModelRef.current : normalizedModel;
      const latestProviderPreset = latestSettingsLoaded ? providerPresetRef.current : undefined;
      const modelResolution = resolveSessionEffectiveModel({
        session,
        messages,
        globalModel: latestGlobalModel,
        globalProviderPreset: latestProviderPreset,
      });
      const effectiveModel = modelResolution.model || nextRuntimeSettings.model;
      const resolvedSession: AIChatSession = (
        !modelResolution.isExplicitOverride
        && effectiveModel
        && effectiveModel !== session.runtimeSettings?.model
      )
        ? {
            ...session,
            runtimeSettings: {
              ...nextRuntimeSettings,
              model: effectiveModel,
              modelSource: 'global',
              ...(latestProviderPreset ? { providerPreset: latestProviderPreset } : {}),
            },
          }
        : session;

      setActiveChatSession(resolvedSession);
      onResetSessionTransientStateRef.current?.();
      applyChatClarifications(resolvedSession.clarifications ?? []);
      hasExplicitSessionModelRef.current = modelResolution.isExplicitOverride;
      userSelectedModelRef.current = false;
      setChatModel(effectiveModel);
      setChatReasoningEffort(nextRuntimeSettings.reasoningEffort ?? 'default');
      const persistedReplyLength = session.runtimeSettings?.replyLength;
      hasExplicitSessionReplyLengthRef.current = Boolean(persistedReplyLength);
      setChatReplyLength?.(persistedReplyLength ?? defaultReplyLength);
      setChatToolState(normalizeChatToolState(session.toolState));
      chatController.hydrate({
        session: resolvedSession,
        messages,
        proposals,
        executions,
        composerText: '',
        inspectorSelection: null,
      });
      setParseResult(null);
      setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
      if (!incognitoRef.current) {
        writeAIChatActiveSessionId(chatTopicKey, session.id);
        if (surfaceMode === 'workbench') {
          writeLastWorkbenchAIChatSessionId(session.id);
        }
      }
    } catch {
      // 读取失败时保持当前会话不动，避免半切换状态。
    }
  };

  const handleNewConversation = () => {
    if (chatBusyRef.current || chatController.chatBusy || chatController.messages.length === 0) {
      return;
    }

    sessionLoadSeqRef.current += 1;
    const nextSession = createTransientAIChatSession({
      id: createEphemeralAIChatSessionId(chatTopicKey),
      topicKey: chatTopicKey,
      activeDate: effectiveActiveDate,
      runtimeSettings: {
        ...chatRuntimeSettings,
        ...(normalizedModel ? { model: normalizedModel } : {}),
        modelSource: 'global',
        ...(providerPreset ? { providerPreset } : {}),
      },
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
    onResetSessionTransientStateRef.current?.();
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
    // 瞬态会话未持久化也能先记指针；首条消息落库后指针自然命中（无痕模式不落本地指针）。
    if (!incognitoRef.current) {
      writeAIChatActiveSessionId(chatTopicKey, nextSession.id);
      if (surfaceMode === 'workbench') {
        writeLastWorkbenchAIChatSessionId(nextSession.id);
      }
    }
  };

  // 流式#1/#2 渲染收敛：传给 ComposerBar / ChatMessageList / InspectorPanel 的回调
  // 全部 useCallback 化（controller 命令方法引用经 latest-ref 保持稳定），
  // 流式 flush 与无关状态变化引发的整页重渲染不再击穿子组件 memo。
  const handleChatComposerChange = useCallback((value: string) => {
    chatController.setComposerText(value);
    setInput(value);
  }, [chatController.setComposerText, setInput]);

  const buildPersistedRuntimeSettings = useCallback((
    patch?: Partial<AIModelRuntimeSettings>,
  ): AIModelRuntimeSettings => {
    const existingRuntime = activeSessionRef.current?.runtimeSettings;
    const effectiveModelSource: AIModelRuntimeSettings['modelSource'] =
      patch?.modelSource
      ?? (
        hasExplicitSessionModelRef.current || userSelectedModelRef.current
          ? 'session-override'
          : existingRuntime?.modelSource ?? 'global'
      );
    const effectiveProviderPreset =
      patch?.providerPreset
      ?? providerPresetRef.current
      ?? existingRuntime?.providerPreset;
    return {
      ...chatRuntimeSettingsRef.current,
      ...patch,
      modelSource: effectiveModelSource,
      ...(effectiveProviderPreset ? { providerPreset: effectiveProviderPreset } : {}),
    };
  }, []);

  const handleChatModelChange = useCallback((model: string) => {
    hasExplicitSessionModelRef.current = true;
    userSelectedModelRef.current = true;
    const nextRuntime = buildPersistedRuntimeSettings({
      model,
      modelSource: 'session-override',
      ...(providerPresetRef.current ? { providerPreset: providerPresetRef.current } : {}),
    });
    chatRuntimeSettingsRef.current = nextRuntime;
    setChatModel(model);
    void persistChatSessionPatch({
      runtimeSettings: nextRuntime,
      toolState: chatToolStateRef.current,
    }).catch((error) => {
      console.error('Failed to persist chat model patch:', error);
    });
  }, [buildPersistedRuntimeSettings, persistChatSessionPatch, setChatModel]);

  const handleChatReasoningEffortChange = useCallback((effort: AIModelReasoningEffort) => {
    const nextRuntime = buildPersistedRuntimeSettings({
      reasoningEffort: effort,
    });
    chatRuntimeSettingsRef.current = nextRuntime;
    setChatReasoningEffort(effort);
    void persistChatSessionPatch({
      runtimeSettings: nextRuntime,
      toolState: chatToolStateRef.current,
    }).catch((error) => {
      console.error('Failed to persist chat reasoningEffort patch:', error);
    });
  }, [buildPersistedRuntimeSettings, persistChatSessionPatch, setChatReasoningEffort]);

  const handleChatReplyLengthChange = useCallback((replyLength: AIReplyLength) => {
    userSelectedReplyLengthRef.current = true;
    const nextRuntime = buildPersistedRuntimeSettings({
      replyLength,
    });
    chatRuntimeSettingsRef.current = nextRuntime;
    setChatReplyLength?.(replyLength);
    void persistChatSessionPatch({
      runtimeSettings: nextRuntime,
      toolState: chatToolStateRef.current,
    }).catch((error) => {
      console.error('Failed to persist chat replyLength patch:', error);
    });
  }, [buildPersistedRuntimeSettings, persistChatSessionPatch, setChatReplyLength]);

  const handleChatToolStateChange = useCallback((toolState: AIAssistantDefaultToolState) => {
    chatToolStateRef.current = toolState;
    setChatToolState(toolState);
    const nextRuntime = buildPersistedRuntimeSettings();
    chatRuntimeSettingsRef.current = nextRuntime;
    void persistChatSessionPatch({
      runtimeSettings: nextRuntime,
      toolState,
    }).catch((error) => {
      console.error('Failed to persist chat toolState patch:', error);
    });
  }, [buildPersistedRuntimeSettings, persistChatSessionPatch, setChatToolState]);

  const handleSelectQuickMode = useCallback((mode: AIQuickTaskModeDefinition) => {
    setActiveQuickMode?.(mode);
    // 挂上模式标签后保留已有草稿并聚焦输入框。
    setComposerFocusSignal((current) => current + 1);
  }, [setActiveQuickMode]);

  const handleClearQuickMode = useCallback(() => {
    setActiveQuickMode?.(null);
  }, [setActiveQuickMode]);

  const activateQuickModeById = useCallback((modeId: AIQuickTaskModeDefinition['id']) => {
    const mode = getQuickTaskModeById(modeId);
    if (!mode) {
      return;
    }
    setActiveQuickMode?.(mode);
    setComposerFocusSignal((current) => current + 1);
  }, [setActiveQuickMode]);

  const handleQuickPhrase = useCallback((phrase: string) => {
    const matchedMode = getQuickTaskModeByLabel(phrase);
    if (matchedMode) {
      handleSelectQuickMode(matchedMode);
      return;
    }
    chatController.setComposerText(phrase);
    setInput(phrase);
    setComposerFocusSignal((current) => current + 1);
  }, [chatController.setComposerText, handleSelectQuickMode, setInput]);

  /** 引用用户消息回填输入框（及当时所选模式）并聚焦（不自动发送，保留编辑余地）。 */
  const handleEditUserMessage = useCallback((
    text: string,
    quickMode?: AIChatMessageQuickMode,
  ) => {
    chatController.setComposerText(text);
    setInput(text);
    setActiveQuickMode?.(quickMode ? getQuickTaskModeById(quickMode.id) : null);
    setComposerFocusSignal((current) => current + 1);
  }, [chatController.setComposerText, setActiveQuickMode, setInput]);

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
    handleSelectQuickMode,
    handleClearQuickMode,
    activateQuickModeById,
    handleQuickPhrase,
    handleEditUserMessage,
  };
}
