import { useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { AIInspectorSelection } from '../../../components/AIAssistant/useAIChatController';
import type { AIQuickTaskModeId } from '../../../shared/ai/quickTaskModes';
import {
  clearLocalAIAssistantDraft,
  getLocalAIAssistantDraftScopeKey,
  writeLocalAIAssistantDraft,
  type AIAssistantLocalDraftSnapshot,
} from '../../../services/aiAssistantDraftStorage';
import { resolveWellnessActiveDate } from '../../../services/wellnessTrends';
import type {
  AIAssistantCoachResponse,
  AIAssistantEntryContext,
  AIAssistantParseResult,
  AIAssistantRecallResult,
} from '../../../types/ai';
import { formatLogicalDate } from '../../../utils/logicalDate';
import {
  buildCrossDayDraftNotice,
  cloneEntryContext,
  EMPTY_CANDIDATE_UI_META,
  EMPTY_CLARIFICATION_SELECTION_DRAFT,
  EMPTY_CLARIFICATION_THREAD_DRAFT,
  formatDate,
  hasMeaningfulWorkingDraftContent,
  readMeaningfulRecoverableDraft,
  type CandidateUiMeta,
  type WorkingDraftSnapshot,
} from '../utils/aiAssistantPageHelpers';

export interface UseAIAssistantDraftAndEntryOptions {
  entryContext: AIAssistantEntryContext | null;
  workingEntryContext: AIAssistantEntryContext | null;
  setWorkingEntryContext: Dispatch<SetStateAction<AIAssistantEntryContext | null>>;
  activeEntryContext: AIAssistantEntryContext | null;
  effectiveActiveDate: string;
  setResolvedActiveDate: Dispatch<SetStateAction<string>>;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  parseResult: AIAssistantParseResult | null;
  setParseResult: Dispatch<SetStateAction<AIAssistantParseResult | null>>;
  setCandidateUiMeta: Dispatch<SetStateAction<CandidateUiMeta>>;
  setWriteFeedback: Dispatch<SetStateAction<{
    type: 'success' | 'error';
    text: string;
  } | null>>;
  confirmedTaskFingerprintsRef: MutableRefObject<Set<string>>;
  recallQuery: string;
  setRecallQuery: Dispatch<SetStateAction<string>>;
  recallResult: AIAssistantRecallResult | null;
  setRecallResult: Dispatch<SetStateAction<AIAssistantRecallResult | null>>;
  setRecallError: Dispatch<SetStateAction<string | null>>;
  coachInput: string;
  setCoachInput: Dispatch<SetStateAction<string>>;
  coachResult: AIAssistantCoachResponse | null;
  setCoachResult: Dispatch<SetStateAction<AIAssistantCoachResponse | null>>;
  setCoachError: Dispatch<SetStateAction<string | null>>;
  chatComposerText: string;
  chatInspectorOpen: boolean;
  chatInspectorSelection: AIInspectorSelection | null;
  chatHydrate: (next: {
    composerText?: string;
    inspectorOpen?: boolean;
    inspectorSelection?: AIInspectorSelection | null;
  }) => void;
  setChatComposerText: (text: string) => void;
  activateQuickModeById: (modeId: AIQuickTaskModeId) => void;
  dayStartHour?: number;
  logicalToday?: string;
  isDrawerSurface?: boolean;
  isSurfaceActive?: boolean;
  incognito?: boolean;
}

export function useAIAssistantDraftAndEntry({
  entryContext,
  workingEntryContext,
  setWorkingEntryContext,
  activeEntryContext,
  effectiveActiveDate,
  setResolvedActiveDate,
  input,
  setInput,
  parseResult,
  setParseResult,
  setCandidateUiMeta,
  setWriteFeedback,
  confirmedTaskFingerprintsRef,
  recallQuery,
  setRecallQuery,
  recallResult,
  setRecallResult,
  setRecallError,
  coachInput,
  setCoachInput,
  coachResult,
  setCoachResult,
  setCoachError,
  chatComposerText,
  chatInspectorOpen,
  chatInspectorSelection,
  chatHydrate,
  setChatComposerText,
  activateQuickModeById,
  dayStartHour = 0,
  logicalToday,
  isDrawerSurface = false,
  isSurfaceActive = true,
  incognito = false,
}: UseAIAssistantDraftAndEntryOptions) {
  // 2026-11-12 跨日草稿提示：日记草稿候选没有日期字段，确认恒写入当前生效日期。
  // 提示内容由下方生效日期监听统一写入（随候选镜像与翻日变化刷新）。
  const [restoredDraftDateNotice, setRestoredDraftDateNotice] = useState<string | null>(null);
  const [recoverableDraft, setRecoverableDraft] = useState<AIAssistantLocalDraftSnapshot | null>(
    () => readMeaningfulRecoverableDraft(entryContext),
  );
  // 正式版对话形态：未发送的对话草稿与详情栏状态在进入页面时自动恢复（旧版经手动恢复按钮）。
  const chatDraftRestoreAppliedRef = useRef(false);
  const appliedEntryRequestIdRef = useRef<string | null>(null);
  const draftScopeKeyRef = useRef(getLocalAIAssistantDraftScopeKey(entryContext));

  const activeDraftScopeKey = getLocalAIAssistantDraftScopeKey(activeEntryContext);
  const incomingEntryDraftScopeKey = getLocalAIAssistantDraftScopeKey(entryContext);

  // 包3 G6 跨天翻日 + AI-02/AI-16：无入口日期时跟随逻辑「今天」（dayStartHour + 定时 +
  // 窗口可见性），带入口日期保持冻结（评测锚点合同「以注入 activeDate 为唯一锚点」不变）。
  useEffect(() => {
    const entryDate = activeEntryContext?.activeDate;
    if (entryDate) {
      setResolvedActiveDate(resolveWellnessActiveDate(entryDate, formatLogicalDate(new Date(), dayStartHour)));
      return undefined;
    }
    if (logicalToday) {
      setResolvedActiveDate((current) => (current === logicalToday ? current : logicalToday));
      return undefined;
    }
    const syncToToday = () => {
      const today = formatLogicalDate(new Date(), dayStartHour);
      setResolvedActiveDate((current) => (current === today ? current : today));
    };
    syncToToday();
    const intervalId = window.setInterval(syncToToday, 60_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncToToday();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeEntryContext?.activeDate, dayStartHour, logicalToday, setResolvedActiveDate]);

  // 2026-11-12 跨日草稿提示（D5）：单一写入点，随候选镜像与生效日期（含跨换日点翻日）变化主动提示/清除。
  useEffect(() => {
    setRestoredDraftDateNotice(
      buildCrossDayDraftNotice(parseResult?.parsedAt ?? null, parseResult, effectiveActiveDate, dayStartHour),
    );
  }, [parseResult, effectiveActiveDate, dayStartHour]);

  // 自动恢复未发送的对话草稿与详情栏状态（仅执行一次；旧解析字段不经此恢复）。
  useEffect(() => {
    if (incognito || chatDraftRestoreAppliedRef.current) {
      return;
    }
    const draft = recoverableDraft;
    if (!draft || (!draft.chatComposerText?.trim() && (!draft.chatInspectorOpen || isDrawerSurface))) {
      return;
    }
    chatDraftRestoreAppliedRef.current = true;
    chatHydrate({
      composerText: draft.chatComposerText?.trim() ? draft.chatComposerText : '',
      inspectorOpen: isDrawerSurface ? false : Boolean(draft.chatInspectorOpen),
      inspectorSelection: isDrawerSurface ? null : (draft.chatInspectorSelection ?? null),
    });
    // 仅在挂载时恢复一次。
  }, []);

  const createWorkingDraftSnapshot = (): WorkingDraftSnapshot => ({
    input,
    parseResult,
    recallQuery,
    recallResult,
    coachInput,
    coachResult,
    chatComposerText,
    chatInspectorOpen: isDrawerSurface ? false : chatInspectorOpen,
    chatInspectorSelection: isDrawerSurface ? null : chatInspectorSelection,
  });

  // 草稿留存合同保留旧澄清字段形状（兼容已存草稿）；交互下线后恒写空值。
  const createLocalDraftSnapshot = (): AIAssistantLocalDraftSnapshot => ({
    savedAt: new Date().toISOString(),
    followUpInput: '',
    clarificationThread: EMPTY_CLARIFICATION_THREAD_DRAFT,
    clarificationSelections: EMPTY_CLARIFICATION_SELECTION_DRAFT,
    ...createWorkingDraftSnapshot(),
  });

  const saveCurrentWorkingDraftSnapshot = () => {
    if (incognito) {
      clearLocalAIAssistantDraft(activeDraftScopeKey);
      clearLocalAIAssistantDraft(draftScopeKeyRef.current);
      setRecoverableDraft(null);
      return;
    }
    const currentDraftSnapshot = createLocalDraftSnapshot();
    if (hasMeaningfulWorkingDraftContent(currentDraftSnapshot, activeEntryContext)) {
      writeLocalAIAssistantDraft(currentDraftSnapshot, activeDraftScopeKey);
      setRecoverableDraft(currentDraftSnapshot);
    }
  };

  const flushComposerDraft = (draftText: string) => {
    if (incognito) {
      clearLocalAIAssistantDraft(draftScopeKeyRef.current);
      return;
    }
    const nextSnapshot: AIAssistantLocalDraftSnapshot = {
      ...createLocalDraftSnapshot(),
      chatComposerText: draftText,
    };
    if (!hasMeaningfulWorkingDraftContent(nextSnapshot, activeEntryContext)) {
      return;
    }
    const persistedSnapshot: AIAssistantLocalDraftSnapshot = isDrawerSurface
      ? {
          ...nextSnapshot,
          chatInspectorOpen: recoverableDraft?.chatInspectorOpen,
          chatInspectorSelection: recoverableDraft?.chatInspectorSelection,
        }
      : nextSnapshot;
    writeLocalAIAssistantDraft(persistedSnapshot, draftScopeKeyRef.current);
  };

  useEffect(() => {
    if (incognito) {
      clearLocalAIAssistantDraft(activeDraftScopeKey);
      setRecoverableDraft(null);
      return;
    }
    setRecoverableDraft(readMeaningfulRecoverableDraft(activeEntryContext));
  }, [activeDraftScopeKey, activeEntryContext, incognito]);

  useEffect(() => {
    const snapshot = createLocalDraftSnapshot();
    const snapshotScopeKey = draftScopeKeyRef.current;

    if (incognito) {
      clearLocalAIAssistantDraft(snapshotScopeKey);
      if (activeDraftScopeKey !== snapshotScopeKey) {
        clearLocalAIAssistantDraft(activeDraftScopeKey);
      }
      setRecoverableDraft(null);
      return;
    }

    if (!hasMeaningfulWorkingDraftContent(snapshot, activeEntryContext)) {
      return;
    }

    // 侧边抽屉打开时保留全屏工作台既有右栏展开偏好，避免互相覆盖。
    const persistedSnapshot: AIAssistantLocalDraftSnapshot = isDrawerSurface
      ? {
          ...snapshot,
          chatInspectorOpen: recoverableDraft?.chatInspectorOpen,
          chatInspectorSelection: recoverableDraft?.chatInspectorSelection,
        }
      : snapshot;

    writeLocalAIAssistantDraft(persistedSnapshot, snapshotScopeKey);
    setRecoverableDraft(persistedSnapshot);
  }, [
    activeDraftScopeKey,
    coachInput,
    coachResult,
    chatComposerText,
    chatInspectorOpen,
    chatInspectorSelection,
    incognito,
    input,
    parseResult,
    recallQuery,
    recallResult,
    activeEntryContext,
    isDrawerSurface,
  ]);

  useEffect(() => {
    if (!isSurfaceActive) {
      return;
    }
    if (!entryContext) {
      if (hasMeaningfulWorkingDraftContent({
        input,
        parseResult,
        recallQuery,
        recallResult,
        coachInput,
        coachResult,
      }, activeEntryContext)) {
        return;
      }

      appliedEntryRequestIdRef.current = null;
      draftScopeKeyRef.current = getLocalAIAssistantDraftScopeKey(null);
      if (workingEntryContext) {
        setWorkingEntryContext(null);
      }
      return;
    }

    if (appliedEntryRequestIdRef.current === entryContext.requestId) {
      return;
    }

    if (hasMeaningfulWorkingDraftContent({
      input,
      parseResult,
      recallQuery,
      recallResult,
      coachInput,
      coachResult,
    }, activeEntryContext)) {
      return;
    }

    appliedEntryRequestIdRef.current = entryContext.requestId;
    setWorkingEntryContext(cloneEntryContext(entryContext));
    draftScopeKeyRef.current = incomingEntryDraftScopeKey;
    confirmedTaskFingerprintsRef.current.clear();
    const nextSuggestedInput = entryContext.suggestedInput ?? '';

    setInput('');
    setChatComposerText('');
    setRecallQuery('');
    setCoachInput('');
    setParseResult(null);
    setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    setRecallResult(null);
    setRecallError(null);
    setCoachResult(null);
    setCoachError(null);
    setWriteFeedback(null);

    if (entryContext.initialIntent === 'recall') {
      setRecallQuery(nextSuggestedInput);
      setChatComposerText('');
      return;
    }

    if (entryContext.initialIntent === 'coach') {
      setCoachInput(nextSuggestedInput);
      setChatComposerText('');
      return;
    }

    if (entryContext.initialIntent === 'weekly-reflection') {
      const normalizedSuggested = nextSuggestedInput.trim();
      const shouldPrefill = Boolean(
        normalizedSuggested
        && normalizedSuggested !== '帮我做本周复盘'
        && normalizedSuggested !== '请帮我做一次本周复盘',
      );
      setChatComposerText(shouldPrefill ? normalizedSuggested : '');
      activateQuickModeById('weekly-reflection');
      return;
    }

    setInput('');
    setChatComposerText('');
  }, [
    coachInput,
    coachResult,
    entryContext,
    incomingEntryDraftScopeKey,
    input,
    activateQuickModeById,
    parseResult,
    recallQuery,
    recallResult,
    workingEntryContext,
    activeEntryContext,
    isSurfaceActive,
    setChatComposerText,
  ]);

  return {
    recoverableDraft,
    setRecoverableDraft,
    restoredDraftDateNotice,
    activeDraftScopeKey,
    saveCurrentWorkingDraftSnapshot,
    flushComposerDraft,
  };
}
