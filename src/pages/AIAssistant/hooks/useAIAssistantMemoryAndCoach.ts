import {
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
import {
  activateMemoryCard,
  archiveMemoryCard,
  confirmMemoryDraft,
  deleteMemoryCard,
  saveMemoryDraftAsPending,
  touchMemoryCardUsage,
  updateMemoryCard,
} from '../../../commands/aiMemory';
import {
  buildAIAssistantContextPack,
  searchAIAssistantContextPack,
} from '../../../services/aiAssistantContextPack';
import { collectAIAssistantNotesEvidence } from '../../../services/aiAssistantNotesEvidence';
import { aiClientService } from '../../../services/aiClient';
import { getDB } from '../../../services/db';
import type { AIProviderPreset } from '../../../shared/ai/providerTypes';
import { createEmptyAIAssistantParsePayload } from '../../../shared/ai/schemas';
import type { AppSettings } from '../../../types';
import type {
  AIAssistantCoachResponse,
  AIAssistantEntryContext,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIAssistantRecallResult,
  AIMemoryCard,
} from '../../../types/ai';
import {
  EMPTY_CANDIDATE_UI_META,
  sortMemoryCards,
  type CandidateUiMeta,
  type MemoryFilterKey,
} from '../utils/aiAssistantPageHelpers';

export interface UseAIAssistantMemoryAndCoachOptions {
  settings: AppSettings | null;
  configured: boolean;
  providerPresetId: AIProviderPreset;
  normalizedBaseUrl: string;
  normalizedModel: string;
  streamingEnabled: boolean;
  interactionBusy: boolean;
  pendingActionKey: string | null;
  parseInFlightRef: MutableRefObject<boolean>;
  setIsCoaching: Dispatch<SetStateAction<boolean>>;
  activeEntryContextSource: AIAssistantEntryContext['source'] | undefined;
  effectiveActiveDate: string;
  sourcePage: string;
  sourceLabel?: string;
  sourceIntent?: string;
  contextSummary?: string;
  memoryCards: AIMemoryCard[];
  setMemoryCards: Dispatch<SetStateAction<AIMemoryCard[]>>;
  parseResult: AIAssistantParseResult | null;
  setParseResult: Dispatch<SetStateAction<AIAssistantParseResult | null>>;
  setCandidateUiMeta: Dispatch<SetStateAction<CandidateUiMeta>>;
  createUiId: (prefix: string) => string;
  updateParsedPayload: (
    updater: (current: AIAssistantParsePayload) => AIAssistantParsePayload,
    metaUpdater?: (current: CandidateUiMeta) => CandidateUiMeta,
  ) => void;
  beginConfirmAction: (actionKey: string) => boolean;
  finishConfirmAction: () => void;
  showWriteSuccess: (text: string) => void;
  setWriteFeedback: Dispatch<SetStateAction<{
    type: 'success' | 'error';
    text: string;
  } | null>>;
}

export function useAIAssistantMemoryAndCoach({
  settings,
  configured,
  providerPresetId,
  normalizedBaseUrl,
  normalizedModel,
  streamingEnabled,
  interactionBusy,
  pendingActionKey,
  parseInFlightRef,
  setIsCoaching,
  activeEntryContextSource,
  effectiveActiveDate,
  sourcePage,
  sourceLabel,
  sourceIntent,
  contextSummary,
  memoryCards,
  setMemoryCards,
  parseResult,
  setParseResult,
  setCandidateUiMeta,
  createUiId,
  updateParsedPayload,
  beginConfirmAction,
  finishConfirmAction,
  showWriteSuccess,
  setWriteFeedback,
}: UseAIAssistantMemoryAndCoachOptions) {
  const [coachInput, setCoachInput] = useState('');
  const [coachResult, setCoachResult] = useState<AIAssistantCoachResponse | null>(null);
  const [coachError, setCoachError] = useState<string | null>(null);
  const [memoryEdits, setMemoryEdits] = useState<Record<string, {
    title: string;
    summary: string;
  }>>({});
  const [memoryFilter, setMemoryFilter] = useState<MemoryFilterKey>('all');
  const [recallQuery, setRecallQuery] = useState('');
  const [recallResult, setRecallResult] = useState<AIAssistantRecallResult | null>(null);
  const [recallError, setRecallError] = useState<string | null>(null);
  const [isRecalling, setIsRecalling] = useState(false);
  const coachInFlightRef = useRef(false);
  const recallInFlightRef = useRef(false);
  const recallSeqRef = useRef(0);

  const visibleMemoryCards = memoryCards.filter((card) => !card.deletedAt);
  const activeMemoryCards = visibleMemoryCards.filter((card) => card.status === 'active');
  const pendingMemoryCards = visibleMemoryCards.filter((card) => card.status === 'pending');
  const archivedMemoryCards = visibleMemoryCards.filter((card) => card.status === 'archived');
  const visibleMemorySections = [
    { key: 'active' as const, title: '已确认记忆', cards: activeMemoryCards },
    { key: 'pending' as const, title: '待确认记忆', cards: pendingMemoryCards },
    { key: 'archived' as const, title: '已归档记忆', cards: archivedMemoryCards },
  ].filter((section) => memoryFilter === 'all' || section.key === memoryFilter);
  const hasVisibleMemoryCards = visibleMemorySections.some((section) => section.cards.length > 0);
  const recallMemoryEvidence = recallResult?.matchedEvidence.filter((item) => item.sourceType === 'memory') ?? [];
  const recallHistoryEvidence = recallResult?.matchedEvidence.filter((item) => item.sourceType !== 'memory') ?? [];
  const recallSummary = recallResult?.summary ?? null;
  const coachImportedCandidateCount = coachResult?.ok
    ? coachResult.coached.taskCandidates.length
      + coachResult.coached.taskUpdates.length
      + coachResult.coached.memoryDrafts.length
    : 0;

  const upsertMemoryCard = (nextCard: AIMemoryCard) => {
    setMemoryCards((current) => sortMemoryCards([
      ...current.filter((card) => card.id !== nextCard.id),
      nextCard,
    ]));
  };

  const maybeUpsertMemoryCard = (value: unknown) => {
    if (!value || typeof value !== 'object') {
      return;
    }

    const candidate = value as Partial<AIMemoryCard>;
    if (
      typeof candidate.id !== 'string'
      || typeof candidate.updatedAt !== 'string'
      || typeof candidate.status !== 'string'
    ) {
      return;
    }

    upsertMemoryCard(candidate as AIMemoryCard);
  };

  const removeMemoryEdit = (id: string) => {
    setMemoryEdits((current) => {
      if (!current[id]) {
        return current;
      }

      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  const removeMemoryDraft = (index: number) => {
    updateParsedPayload((current) => ({
      ...current,
      memoryDrafts: (current.memoryDrafts ?? []).filter((_, draftIndex) => draftIndex !== index),
    }));
  };

  const handleSaveMemoryDraftAsPending = async (index: number) => {
    const draft = parseResult?.parsed.memoryDrafts?.[index];
    if (!draft) {
      return;
    }

    if (!beginConfirmAction(`memory-pending:${index}`)) {
      return;
    }

    try {
      const nextCard = await saveMemoryDraftAsPending(draft);
      maybeUpsertMemoryCard(nextCard);
      removeMemoryDraft(index);
      showWriteSuccess('记忆草稿已加入记忆中心');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '保存记忆草稿失败'),
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmMemoryDraft = async (index: number) => {
    const draft = parseResult?.parsed.memoryDrafts?.[index];
    if (!draft) {
      return;
    }

    if (!beginConfirmAction(`memory-active:${index}`)) {
      return;
    }

    try {
      const nextCard = await confirmMemoryDraft(draft);
      maybeUpsertMemoryCard(nextCard);
      removeMemoryDraft(index);
      showWriteSuccess('记忆草稿已转成已确认记忆');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '确认记忆草稿失败'),
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleDismissMemoryDraft = (index: number) => {
    if (interactionBusy || parseInFlightRef.current || pendingActionKey !== null) {
      return;
    }

    removeMemoryDraft(index);
  };

  const handleActivateMemoryCard = async (id: string) => {
    const currentCard = memoryCards.find((card) => card.id === id && !card.deletedAt);
    if (!beginConfirmAction(`memory-card:activate:${id}`)) {
      return;
    }

    try {
      const nextCard = await activateMemoryCard(id);
      if (
        nextCard
        && typeof nextCard === 'object'
        && 'id' in nextCard
        && 'updatedAt' in nextCard
      ) {
        maybeUpsertMemoryCard(nextCard);
      } else if (currentCard) {
        upsertMemoryCard({
          ...currentCard,
          status: 'active',
          updatedAt: new Date().toISOString(),
          lastConfirmedAt: new Date().toISOString(),
        });
      }
      showWriteSuccess('记忆已标记为已确认');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '更新记忆状态失败'),
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleArchiveMemoryCard = async (id: string) => {
    const currentCard = memoryCards.find((card) => card.id === id && !card.deletedAt);
    if (!beginConfirmAction(`memory-card:archive:${id}`)) {
      return;
    }

    try {
      const nextCard = await archiveMemoryCard(id);
      if (
        nextCard
        && typeof nextCard === 'object'
        && 'id' in nextCard
        && 'updatedAt' in nextCard
      ) {
        maybeUpsertMemoryCard(nextCard);
      } else if (currentCard) {
        upsertMemoryCard({
          ...currentCard,
          status: 'archived',
          updatedAt: new Date().toISOString(),
        });
      }
      showWriteSuccess('记忆已归档');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '归档记忆失败'),
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleDeleteMemoryCard = async (id: string) => {
    const currentCard = memoryCards.find((card) => card.id === id && !card.deletedAt);
    if (!beginConfirmAction(`memory-card:delete:${id}`)) {
      return;
    }

    try {
      const nextCard = await deleteMemoryCard(id);
      if (
        nextCard
        && typeof nextCard === 'object'
        && 'id' in nextCard
        && 'updatedAt' in nextCard
      ) {
        maybeUpsertMemoryCard(nextCard);
      } else if (currentCard) {
        const nowIso = new Date().toISOString();
        upsertMemoryCard({
          ...currentCard,
          updatedAt: nowIso,
          deletedAt: nowIso,
        });
      }
      removeMemoryEdit(id);
      showWriteSuccess('记忆已删除');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '删除记忆失败'),
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleStartMemoryEdit = (card: AIMemoryCard) => {
    if (interactionBusy) {
      return;
    }

    setMemoryEdits((current) => ({
      ...current,
      [card.id]: {
        title: card.title,
        summary: card.summary,
      },
    }));
  };

  const handleMemoryEditChange = (
    id: string,
    patch: Partial<{
      title: string;
      summary: string;
    }>,
  ) => {
    setMemoryEdits((current) => ({
      ...current,
      [id]: {
        title: current[id]?.title ?? '',
        summary: current[id]?.summary ?? '',
        ...patch,
      },
    }));
  };

  const handleUpdateMemoryCard = async (id: string) => {
    const draft = memoryEdits[id];
    const currentCard = memoryCards.find((card) => card.id === id && !card.deletedAt);
    const title = draft?.title.trim() ?? '';
    const summary = draft?.summary.trim() ?? '';
    if (!draft || !currentCard || !title || !summary) {
      return;
    }

    if (!beginConfirmAction(`memory-card:update:${id}`)) {
      return;
    }

    try {
      const nextCard = await updateMemoryCard(id, {
        title,
        summary,
      });
      if (
        nextCard
        && typeof nextCard === 'object'
        && 'id' in nextCard
        && 'updatedAt' in nextCard
      ) {
        maybeUpsertMemoryCard(nextCard);
      } else {
        upsertMemoryCard({
          ...currentCard,
          title,
          summary,
          updatedAt: new Date().toISOString(),
        });
      }
      removeMemoryEdit(id);
      showWriteSuccess('记忆已更新');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '更新记忆失败'),
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleRecallSearch = async () => {
    const normalizedQuery = recallQuery.trim();
    if (!normalizedQuery || recallInFlightRef.current || isRecalling || interactionBusy || parseInFlightRef.current || pendingActionKey !== null) {
      return;
    }

    const seq = ++recallSeqRef.current;
    recallInFlightRef.current = true;
    setIsRecalling(true);
    setRecallError(null);

    try {
      const snapshot = await getDB();
      // 笔记证据（2026-11-17 F4）：回看检索可见笔记材料；读取失败降级为空。
      const notesEvidence = await collectAIAssistantNotesEvidence();
      if (seq !== recallSeqRef.current) {
        return;
      }
      const result = searchAIAssistantContextPack(
        buildAIAssistantContextPack(snapshot, {
          source: activeEntryContextSource ?? 'ai-assistant',
          activeDate: effectiveActiveDate,
          memories: memoryCards,
          notes: notesEvidence,
        }),
        normalizedQuery,
      );

      setRecallResult(result);

      const matchedMemoryIds = [...new Set(
        result.matchedEvidence
          .map((item) => item.memoryId)
          .filter((item): item is string => Boolean(item)),
      )];

      if (matchedMemoryIds.length > 0) {
        const touchedCards = await Promise.all(
          matchedMemoryIds.map(async (memoryId) => {
            try {
              return await touchMemoryCardUsage(memoryId);
            } catch {
              return null;
            }
          }),
        );
        if (seq !== recallSeqRef.current) {
          return;
        }
        touchedCards.forEach((card) => maybeUpsertMemoryCard(card));
      }
    } catch (error) {
      if (seq === recallSeqRef.current) {
        setRecallError(toUserFriendlyErrorMessage(error, '本地回看失败'));
      }
    } finally {
      if (seq === recallSeqRef.current) {
        recallInFlightRef.current = false;
        setIsRecalling(false);
      }
    }
  };

  const handleRunCoach = async () => {
    const normalizedCoachInput = coachInput.trim();
    if (
      coachInFlightRef.current
      || parseInFlightRef.current
      || pendingActionKey !== null
      || !settings
      || !configured
      || !normalizedBaseUrl
      || !normalizedModel
      || !normalizedCoachInput
    ) {
      return;
    }

    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
    coachInFlightRef.current = true;
    setIsCoaching(true);
    setCoachError(null);
    setWriteFeedback(null);

    try {
      const snapshot = await getDB();
      // 笔记证据（2026-11-17 F4）：建议通道上下文可见笔记材料；读取失败降级为空。
      const coachNotesEvidence = await collectAIAssistantNotesEvidence();
      const contextPack = buildAIAssistantContextPack(snapshot, {
        source: activeEntryContextSource ?? 'ai-assistant',
        activeDate: effectiveActiveDate,
        memories: memoryCards,
        notes: coachNotesEvidence,
      });
      const result = await aiClientService.runCoach({
        providerPreset: providerPresetId,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        enableStreaming: streamingEnabled,
        input: normalizedCoachInput,
        context: {
          currentDate: effectiveActiveDate,
          timezone,
          currentPage: sourcePage,
          sourceLabel,
          sourceIntent,
          contextSummary,
        },
        contextPack,
      });

      setCoachResult(result);
    } catch (error) {
      setCoachResult(null);
      setCoachError(toUserFriendlyErrorMessage(error, '学业陪跑请求失败'));
    } finally {
      coachInFlightRef.current = false;
      setIsCoaching(false);
    }
  };

  const handleImportCoachCandidates = () => {
    if (!coachResult?.ok || coachImportedCandidateCount === 0 || interactionBusy) {
      return;
    }

    const nextTaskIds = coachResult.coached.taskCandidates.map(() => createUiId('task'));
    const nextTaskUpdateIds = coachResult.coached.taskUpdates.map(() => createUiId('task-update'));
    const hasExistingParseCandidates = Boolean(parseResult && parseResult.ok);

    setParseResult((current) => {
      if (current && current.ok) {
        return {
          ...current,
          warnings: Array.from(new Set([...current.warnings, ...coachResult.warnings])),
          parsed: {
            ...current.parsed,
            clarifications: [
              ...current.parsed.clarifications,
              ...coachResult.coached.clarifications,
            ],
            tasks: [
              ...current.parsed.tasks,
              ...coachResult.coached.taskCandidates,
            ],
            taskUpdates: [
              ...(current.parsed.taskUpdates ?? []),
              ...coachResult.coached.taskUpdates,
            ],
            memoryDrafts: [
              ...(current.parsed.memoryDrafts ?? []),
              ...coachResult.coached.memoryDrafts,
            ],
          },
        };
      }

      return {
        ok: true,
        providerPreset: coachResult.providerPreset,
        providerKind: coachResult.providerKind,
        normalizedBaseUrl: coachResult.normalizedBaseUrl,
        normalizedModel: coachResult.normalizedModel,
        surface: coachResult.surface,
        readiness: coachResult.readiness,
        parsedAt: coachResult.coachedAt,
        latencyMs: coachResult.latencyMs,
        message: '已导入学业陪跑候选',
        warnings: coachResult.warnings,
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          clarifications: coachResult.coached.clarifications,
          tasks: coachResult.coached.taskCandidates,
          taskUpdates: coachResult.coached.taskUpdates,
          memoryDrafts: coachResult.coached.memoryDrafts,
        },
        error: null,
      };
    });

    setCandidateUiMeta((current) => {
      const base = hasExistingParseCandidates ? current : EMPTY_CANDIDATE_UI_META;
      return {
        ...base,
        taskIds: [...base.taskIds, ...nextTaskIds],
        taskUpdateIds: [...base.taskUpdateIds, ...nextTaskUpdateIds],
      };
    });
    showWriteSuccess('学业陪跑生成的候选已带入候选区');
  };

  return {
    coachInput,
    setCoachInput,
    coachResult,
    setCoachResult,
    coachError,
    setCoachError,
    memoryEdits,
    memoryFilter,
    setMemoryFilter,
    recallQuery,
    setRecallQuery,
    recallResult,
    setRecallResult,
    recallError,
    setRecallError,
    isRecalling,
    visibleMemoryCards,
    activeMemoryCards,
    pendingMemoryCards,
    archivedMemoryCards,
    visibleMemorySections,
    hasVisibleMemoryCards,
    recallMemoryEvidence,
    recallHistoryEvidence,
    recallSummary,
    coachImportedCandidateCount,
    removeMemoryEdit,
    handleSaveMemoryDraftAsPending,
    handleConfirmMemoryDraft,
    handleDismissMemoryDraft,
    handleActivateMemoryCard,
    handleArchiveMemoryCard,
    handleDeleteMemoryCard,
    handleStartMemoryEdit,
    handleMemoryEditChange,
    handleUpdateMemoryCard,
    handleRecallSearch,
    handleRunCoach,
    handleImportCoachCandidates,
  };
}
