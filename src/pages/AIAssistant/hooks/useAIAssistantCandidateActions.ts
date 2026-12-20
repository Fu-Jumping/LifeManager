import {
  startTransition,
  useCallback,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import {
  appendDailySummaryDraft,
  confirmDietCandidate,
  confirmFocusCandidate,
  confirmHabitCandidate,
  confirmHabitRecordCandidate,
  confirmProjectProgressCandidate,
  confirmSleepCandidate,
  confirmTaskUpdateCandidate,
  confirmWaterCandidate,
  confirmWeeklyReviewDraft,
} from '../../../commands/aiAssistant';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import { taskRepository } from '../../../repositories/taskRepository';
import { executeAIActionProposal } from '../../../services/aiActionExecutor';
import {
  buildAIAssistantAutoActionPlan,
  executeAIAssistantAutoActionPlan,
  undoAIAssistantAutoAction,
  type AIAssistantAutoActionExecutionHistoryItem,
  type AIAssistantUndoableAutoAction,
} from '../../../services/aiAssistantAutoActions';
import { aiClientService } from '../../../services/aiClient';
import { getDB } from '../../../services/db';
import { buildRecentWellnessDigest } from '../../../services/wellnessTrends';
import { getAIProviderPreset } from '../../../shared/ai/providerPresets';
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
import type { AIProviderPreset } from '../../../shared/ai/providerTypes';
import { createEmptyAIAssistantParsePayload } from '../../../shared/ai/schemas';
import type { AppSettings, Habit, ProgressRecord, Task } from '../../../types';
import type {
  AIAssistantEntryContext,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIAssistantTaskCandidate,
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
} from '../../../types/ai';
import {
  applyTaskCandidateDefaults,
  applyTaskDefaultsToPayload,
  buildTaskCandidateAuditProposal,
  createTaskCandidateFingerprint,
  EMPTY_CANDIDATE_UI_META,
  filterConfirmedTaskCandidates,
  formatDate,
  normalizeParseResult,
  shiftWeekRange,
  type CandidateUiMeta,
} from '../utils/aiAssistantPageHelpers';

export interface UseAIAssistantCandidateActionsOptions {
  settings: AppSettings | null;
  configured: boolean;
  providerPresetId: AIProviderPreset;
  normalizedBaseUrl: string;
  normalizedModel: string;
  streamingEnabled: boolean;
  allowWellnessWrites: boolean;
  isDrawerSurface: boolean;
  interactionBusy: boolean;
  pendingActionKey: string | null;
  pendingActionRef?: MutableRefObject<string | null>;
  parseInFlightRef: MutableRefObject<boolean>;
  confirmedTaskFingerprintsRef: MutableRefObject<Set<string>>;
  parseResult: AIAssistantParseResult | null;
  setParseResult: Dispatch<SetStateAction<AIAssistantParseResult | null>>;
  candidateUiMeta: CandidateUiMeta;
  setCandidateUiMeta: Dispatch<SetStateAction<CandidateUiMeta>>;
  setInput: Dispatch<SetStateAction<string>>;
  setIsParsing: Dispatch<SetStateAction<boolean>>;
  setWriteFeedback: Dispatch<SetStateAction<{
    type: 'success' | 'error';
    text: string;
  } | null>>;
  showWriteSuccess: (text: string) => void;
  beginConfirmAction: (actionKey: string) => boolean;
  finishConfirmAction: () => void;
  updateParsedPayload: (
    updater: (current: AIAssistantParsePayload) => AIAssistantParsePayload,
    metaUpdater?: (current: CandidateUiMeta) => CandidateUiMeta,
  ) => void;
  createUiId: (prefix: string) => string;
  createCandidateUiMeta: (payload: AIAssistantParsePayload) => CandidateUiMeta;
  availableTasks: Task[];
  applyAvailableTasks: (tasks: Task[] | undefined | null) => void;
  applyAvailableHabits: (habits: Habit[] | undefined | null) => void;
  effectiveActiveDate: string;
  effectiveWeekRange: { start: string; end: string };
  projectProgressWriteSource: NonNullable<ProgressRecord['source']>;
  activeEntryContextSource: AIAssistantEntryContext['source'] | undefined;
  sourcePage: string;
  sourceLabel?: string;
  sourceIntent?: string;
  contextSummary?: string;
  chatSessionId: string;
  chatActiveSessionId?: string | null;
  chatMessages: AIChatMessage[];
  chatExecutions: AIActionExecution[];
  chatHydrate: (next: {
    messages?: AIChatMessage[];
    executions?: AIActionExecution[];
  }) => void;
  chatUpsertExecution?: (execution: AIActionExecution) => void;
  chatUndoExecution?: (executionId: string) => Promise<void>;
  setChatComposerText: (text: string) => void;
  removePoolCandidatesByEntity: (kind: 'tasks' | 'taskUpdates', label: string) => void;
  setAutoActionHistory: Dispatch<SetStateAction<AIAssistantAutoActionExecutionHistoryItem[]>>;
  latestUndoableAction: AIAssistantUndoableAutoAction | null;
  setLatestUndoableAction: Dispatch<SetStateAction<AIAssistantUndoableAutoAction | null>>;
  saveCurrentWorkingDraftSnapshot: () => void;
  incognito?: boolean;
}

export function useAIAssistantCandidateActions({
  settings,
  configured,
  providerPresetId,
  normalizedBaseUrl,
  normalizedModel,
  streamingEnabled,
  allowWellnessWrites,
  isDrawerSurface,
  interactionBusy,
  pendingActionKey,
  pendingActionRef,
  parseInFlightRef,
  confirmedTaskFingerprintsRef,
  parseResult,
  setParseResult,
  candidateUiMeta,
  setCandidateUiMeta,
  setInput,
  setIsParsing,
  setWriteFeedback,
  showWriteSuccess,
  beginConfirmAction,
  finishConfirmAction,
  updateParsedPayload,
  createUiId,
  createCandidateUiMeta,
  availableTasks,
  applyAvailableTasks,
  applyAvailableHabits,
  effectiveActiveDate,
  effectiveWeekRange,
  projectProgressWriteSource,
  activeEntryContextSource,
  sourcePage,
  sourceLabel,
  sourceIntent,
  contextSummary,
  chatSessionId,
  chatActiveSessionId,
  chatMessages,
  chatExecutions,
  chatHydrate,
  chatUpsertExecution,
  chatUndoExecution,
  setChatComposerText,
  removePoolCandidatesByEntity,
  setAutoActionHistory,
  latestUndoableAction,
  setLatestUndoableAction,
  saveCurrentWorkingDraftSnapshot,
  incognito = false,
}: UseAIAssistantCandidateActionsOptions) {
  // 双澄清面收口：解析重试只剩输入文本（追问线程随交互下线一并移除）。
  const lastParseAttemptRef = useRef<{
    input: string;
  } | null>(null);
  const candidateUiMetaRef = useRef<CandidateUiMeta>(candidateUiMeta);
  candidateUiMetaRef.current = candidateUiMeta;
  const dismissedUiIdsRef = useRef<Set<string>>(new Set());

  const isDismissBlocked = (): boolean =>
    parseInFlightRef.current || Boolean(pendingActionRef?.current) || pendingActionKey !== null;

  const dismissByStableId = (
    ids: string[],
    index: number,
    removeFn: () => void,
  ): void => {
    if (isDismissBlocked()) {
      return;
    }
    const stableId = ids[index];
    if (stableId && dismissedUiIdsRef.current.has(stableId)) {
      return;
    }
    if (stableId) {
      dismissedUiIdsRef.current.add(stableId);
    }
    removeFn();
  };

  /**
   * 阶段 2（H5）：候选确认后同步消息流 candidate-set 块——内存态 hydrate 与
   * 持久化补丁（patchMessage）同笔完成；此前只同步内存，恢复路径把库中原始
   * 消息块整块 hydrate 回内存，已确认候选「复活」且指纹不重建，再点即重复建。
   */
  const syncCandidateSetBlocksAfterConfirm = useCallback(async () => {
    // 指纹比对两侧须同一形态：确认侧候选来自 parseResult（经 applyTaskCandidateDefaults
    // 填充 scene/quadrant/status 等默认值），块内是原始载荷——先做同款默认值填充
    // 再取指纹，否则默认值推断使指纹错位、补丁永远不生效（H5 实测踩坑）。
    const isConfirmed = (candidate: AIAssistantTaskCandidate) =>
      confirmedTaskFingerprintsRef.current.has(
        createTaskCandidateFingerprint(applyTaskCandidateDefaults(candidate, settings)),
      );
    const changedMessages: Array<{ id: string; blocks: AIChatBlock[] }> = [];
    const nextMessages = chatMessages.map((message) => {
      let changed = false;
      const blocks = message.blocks.map((block) => {
        if (block.kind !== 'candidate-set' || !block.payload.tasks.some(isConfirmed)) {
          return block;
        }
        changed = true;
        return {
          ...block,
          payload: {
            ...block.payload,
            tasks: block.payload.tasks.filter((candidate) => !isConfirmed(candidate)),
          },
        };
      });
      if (!changed) {
        return message;
      }
      changedMessages.push({ id: message.id, blocks });
      return { ...message, blocks };
    });
    if (changedMessages.length === 0) {
      return;
    }
    chatHydrate({ messages: nextMessages });
    if (!incognito) {
      await Promise.all(changedMessages.map((changed) => (
        aiChatRepository.patchMessage(changed.id, { blocks: changed.blocks })
      )));
    }
  }, [chatHydrate, chatMessages, incognito, settings, confirmedTaskFingerprintsRef]);

  /**
   * 候选组批量确认（侧边栏#4）：通知型入口——读右栏当前编辑值
   * （parseResult.parsed 的任务候选）执行确认，不再信任消息块内快照 payload；
   * 确认后同步消息流 candidate-set 块的 payload，避免残留已写入候选。
   */
  const handleConfirmAllCandidates = useCallback(async () => {
    const payloadTasks = parseResult?.parsed.tasks ?? [];
    if (!parseResult || payloadTasks.length === 0) {
      return;
    }
    if (!beginConfirmAction('chat-confirm-all')) {
      return;
    }
    let confirmedCount = 0;
    const auditProposals: AIActionProposal[] = [];
    const auditExecutions: AIActionExecution[] = [];
    try {
      for (const candidate of payloadTasks) {
        if (!candidate.title.trim()) {
          continue;
        }
        const fingerprint = createTaskCandidateFingerprint(candidate);
        if (confirmedTaskFingerprintsRef.current.has(fingerprint)) {
          continue;
        }
        const proposal = buildTaskCandidateAuditProposal(
          candidate,
          chatActiveSessionId ?? chatSessionId,
        );
        const result = await executeAIActionProposal({
          proposal,
          activeDate: effectiveActiveDate,
          weekRange: effectiveWeekRange,
          executor: 'user-confirmed',
          nowIso: new Date().toISOString(),
        });
        confirmedTaskFingerprintsRef.current.add(fingerprint);
        // P4-S5：确认成功后从池中移除同实体任务候选。
        removePoolCandidatesByEntity('tasks', candidate.title);
        auditProposals.push(result.proposal);
        auditExecutions.push(result.execution);
        confirmedCount += 1;
      }
      if (confirmedCount > 0) {
        // 审计凭据持久化（提案 + 执行记录）：失败不回滚已发生的写入，
        // 以可见反馈暴露（与回合落库失败分型同语义）。
        try {
          if (!incognito) {
            await aiChatRepository.saveProposals(auditProposals);
            for (const execution of auditExecutions) {
              await aiChatRepository.saveExecution(execution);
            }
          }
          if (chatUpsertExecution) {
            for (const execution of auditExecutions) {
              chatUpsertExecution(execution);
            }
          } else {
            chatHydrate({
              executions: [...chatExecutions, ...auditExecutions],
            });
          }
        } catch (auditError) {
          setWriteFeedback({
            type: 'error',
            text: `任务已保存，但操作记录未能同步写入：${toUserFriendlyErrorMessage(auditError, '请稍后重试')}`,
          });
        }
        applyAvailableTasks(await taskRepository.readAll());
        showWriteSuccess(`${confirmedCount} 条任务候选已写入任务管理`);
      }
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '批量确认保存失败'),
      });
    } finally {
      if (confirmedCount > 0) {
        const keptTaskIndices = new Set<number>();
        payloadTasks.forEach((candidate, taskIndex) => {
          if (!confirmedTaskFingerprintsRef.current.has(createTaskCandidateFingerprint(candidate))) {
            keptTaskIndices.add(taskIndex);
          }
        });
        updateParsedPayload((current) => ({
          ...current,
          tasks: current.tasks.filter(
            (candidate) => !confirmedTaskFingerprintsRef.current.has(
              createTaskCandidateFingerprint(candidate),
            ),
          ),
        }), (current) => ({
          ...current,
          taskIds: current.taskIds.filter((_, taskIndex) => keptTaskIndices.has(taskIndex)),
        }));
        await syncCandidateSetBlocksAfterConfirm().catch(() => undefined);
      }
      finishConfirmAction();
    }
  }, [
    beginConfirmAction,
    chatActiveSessionId,
    chatExecutions,
    chatHydrate,
    chatSessionId,
    chatUpsertExecution,
    confirmedTaskFingerprintsRef,
    effectiveActiveDate,
    effectiveWeekRange,
    finishConfirmAction,
    parseResult,
    removePoolCandidatesByEntity,
    showWriteSuccess,
    syncCandidateSetBlocksAfterConfirm,
    updateParsedPayload,
    applyAvailableTasks,
    setWriteFeedback,
  ]);

  /** 候选组批量忽略：纯 UI 状态操作，按指纹移除任务候选，不动任何已写入数据。 */
  const handleIgnoreAllCandidates = useCallback((payload: AIAssistantParsePayload) => {
    if (!parseResult || payload.tasks.length === 0) {
      return;
    }
    const toFingerprint = (candidate: AIAssistantParsePayload['tasks'][number]) =>
      createTaskCandidateFingerprint(applyTaskCandidateDefaults(candidate, settings));
    const ignoredFingerprints = new Set(payload.tasks.map(toFingerprint));
    const keptTaskIndices = new Set<number>();
    parseResult.parsed.tasks.forEach((candidate, taskIndex) => {
      if (!ignoredFingerprints.has(toFingerprint(candidate))) {
        keptTaskIndices.add(taskIndex);
      }
    });
    updateParsedPayload((current) => ({
      ...current,
      tasks: current.tasks.filter(
        (candidate) => !ignoredFingerprints.has(toFingerprint(candidate)),
      ),
    }), (current) => ({
      ...current,
      taskIds: current.taskIds.filter((_, taskIndex) => keptTaskIndices.has(taskIndex)),
    }));
  }, [parseResult, settings, updateParsedPayload]);

  const handleUndoLatestAutoAction = async () => {
    if (!latestUndoableAction) {
      return;
    }

    if (!beginConfirmAction(`undo:auto:${latestUndoableAction.id}`)) {
      return;
    }

    try {
      if (latestUndoableAction.kind === 'agent-undo-token' && chatUndoExecution) {
        await chatUndoExecution(latestUndoableAction.executionId);
        setLatestUndoableAction(null);
        return;
      }
      await undoAIAssistantAutoAction(latestUndoableAction);
      if (latestUndoableAction.kind === 'task-status-update') {
        const nextTasks = await taskRepository.readAll();
        applyAvailableTasks(nextTasks);
      }
      setLatestUndoableAction(null);
      showWriteSuccess('已撤销刚才的自动执行');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '撤销自动执行失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  // 2026-11-12：旧解析面板下线后 handleRestoreDraft 已无调用方，随本轮体检删除。
  // 对话草稿的自动恢复仍由挂载时的 chatDraftRestore 副作用承担；右栏候选镜像
  // 以最新一轮为唯一数据源，跨会话不恢复，跨日风险由 parseResult 副作用的提示承担。

  const handleClearParseWorkspace = () => {
    if (interactionBusy) {
      return;
    }

    saveCurrentWorkingDraftSnapshot();

    confirmedTaskFingerprintsRef.current.clear();
    lastParseAttemptRef.current = null;
    setInput('');
    setChatComposerText('');
    setParseResult(null);
    setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    setWriteFeedback(null);
  };

  const runParse = async (submittedInput: string) => {
    if (
      parseInFlightRef.current
      || Boolean(pendingActionRef?.current)
      || pendingActionKey !== null
    ) {
      return;
    }

    if (
      !settings
      || !configured
      || !normalizedBaseUrl
      || !normalizedModel
      || !submittedInput.trim()
    ) {
      return;
    }

    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
    const now = new Date();
    lastParseAttemptRef.current = {
      input: submittedInput,
    };

    parseInFlightRef.current = true;
    setIsParsing(true);
    setWriteFeedback(null);
    try {
      const recentWellnessDigest = sourcePage === 'diet-record' || sourcePage === 'health-record'
        ? buildRecentWellnessDigest(await getDB(), effectiveActiveDate, formatDate(now))
        : undefined;
      const result = await aiClientService.parseInput({
        providerPreset: providerPresetId,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        enableStreaming: streamingEnabled,
        input: submittedInput,
        context: {
          currentDate: effectiveActiveDate,
          timezone,
          weekStartDate: effectiveWeekRange.start,
          weekEndDate: effectiveWeekRange.end,
          activeDate: effectiveActiveDate,
          dailyWaterGoal: settings.diet.dailyWaterGoal,
          currentPage: sourcePage,
          sourceLabel,
          sourceIntent,
          contextSummary,
          recentWellnessDigest,
        },
      });
      const normalizedResult = normalizeParseResult(result, settings);
      const filteredResult = {
        ...normalizedResult,
        parsed: applyTaskDefaultsToPayload(
          filterConfirmedTaskCandidates(
            normalizedResult.parsed,
            confirmedTaskFingerprintsRef.current,
          ),
          settings,
        ),
      };
      const autoActionPlan = isDrawerSurface
        ? buildAIAssistantAutoActionPlan({
          payload: filteredResult.parsed,
          availableTasks,
          source: activeEntryContextSource ?? 'ai-assistant',
        })
        : null;
      const autoActionExecution = (
        autoActionPlan
        && (
          autoActionPlan.taskStatusUpdates.length > 0
          || autoActionPlan.dailySummaryAppend
          || autoActionPlan.weeklyReviewAppend
        )
      )
        ? await executeAIAssistantAutoActionPlan({
          plan: autoActionPlan,
          activeDate: effectiveActiveDate,
          weekRange: effectiveWeekRange,
          source: 'drawer',
        })
        : null;
      const nextParsedPayload = autoActionExecution
        ? {
          ...filteredResult.parsed,
          taskUpdates: (filteredResult.parsed.taskUpdates ?? []).filter(
            (_, candidateIndex) => !autoActionExecution.consumedTaskUpdateIndexes.includes(candidateIndex),
          ),
          dailySummaryDraft: autoActionExecution.consumedDailySummaryDraft
            ? null
            : filteredResult.parsed.dailySummaryDraft,
          weeklyReviewDraft: autoActionExecution.consumedWeeklyReviewDraft
            ? null
            : filteredResult.parsed.weeklyReviewDraft,
        }
        : filteredResult.parsed;

      startTransition(() => {
        setParseResult({
          ...filteredResult,
          parsed: nextParsedPayload,
        });
        setCandidateUiMeta(createCandidateUiMeta(nextParsedPayload));
        if (autoActionExecution?.updatedTasks) {
          applyAvailableTasks(autoActionExecution.updatedTasks);
        }
        if (autoActionExecution?.history.length) {
          setAutoActionHistory((current) => [
            ...autoActionExecution.history,
            ...current,
          ].slice(0, 20));
        }
        if (autoActionExecution?.undoableActions.length) {
          setLatestUndoableAction(
            autoActionExecution.undoableActions[autoActionExecution.undoableActions.length - 1] ?? null,
          );
          showWriteSuccess('已自动执行低风险动作，可立即撤销');
        }
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message
          : '解析请求失败';
      const providerPreset = getAIProviderPreset(providerPresetId);

      startTransition(() => {
        setParseResult({
          ok: false,
          providerPreset: providerPresetId,
          providerKind: providerPreset?.kind ?? 'openai-compatible',
          normalizedBaseUrl,
          normalizedModel,
          surface: 'responses',
          readiness: 'red',
          parsedAt: new Date().toISOString(),
          latencyMs: 0,
          message: '解析失败',
          warnings: [],
          parsed: createEmptyAIAssistantParsePayload(),
          error: {
            code: 'network',
            retryable: true,
            message,
          },
        });
        setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
      });
    } finally {
      parseInFlightRef.current = false;
      setIsParsing(false);
    }
  };

  const handleRetryParse = async () => {
    const lastParseAttempt = lastParseAttemptRef.current;
    if (!lastParseAttempt) {
      return;
    }

    await runParse(lastParseAttempt.input);
  };

  const handleConfirmTask = async (index: number) => {
    const candidate = parseResult?.parsed.tasks[index];
    if (!candidate || !candidate.title.trim()) {
      return;
    }

    // H5 幂等指纹守卫：同一候选已确认过（指纹在集）不再二次写库。
    if (confirmedTaskFingerprintsRef.current.has(createTaskCandidateFingerprint(candidate))) {
      setWriteFeedback({
        type: 'success',
        text: '该任务候选此前已确认写入，未重复建任务。',
      });
      return;
    }

    if (!beginConfirmAction(`task:${index}`)) {
      return;
    }
    try {
      // H5 审计化：走合成提案 → 执行器（内含执行前复验）→ 执行记录链路。
      const proposal = buildTaskCandidateAuditProposal(
        candidate,
        chatActiveSessionId ?? chatSessionId,
      );
      const result = await executeAIActionProposal({
        proposal,
        activeDate: effectiveActiveDate,
        weekRange: effectiveWeekRange,
        executor: 'user-confirmed',
        nowIso: new Date().toISOString(),
      });
      confirmedTaskFingerprintsRef.current.add(createTaskCandidateFingerprint(candidate));
      // P4-S5：确认成功后从池中移除同实体任务候选。
      removePoolCandidatesByEntity('tasks', candidate.title);
      if (chatUpsertExecution) {
        chatUpsertExecution(result.execution);
      } else {
        chatHydrate({
          executions: [...chatExecutions, result.execution],
        });
      }
      // 审计凭据持久化：失败不回滚已发生的写入，以可见反馈暴露。
      try {
        if (!incognito) {
          await aiChatRepository.saveProposals([result.proposal]);
          await aiChatRepository.saveExecution(result.execution);
        }
      } catch (auditError) {
        setWriteFeedback({
          type: 'error',
          text: `任务已写入，但审计记录保存失败：${auditError instanceof Error && auditError.message.trim() ? auditError.message : '未知原因'}`,
        });
      }
      applyAvailableTasks(await taskRepository.readAll());
      updateParsedPayload((current) => ({
        ...current,
        tasks: current.tasks.filter((_, taskIndex) => taskIndex !== index),
      }), (current) => ({
        ...current,
        taskIds: current.taskIds.filter((_, taskIndex) => taskIndex !== index),
      }));
      // 同步消息流 candidate-set 块（含持久化补丁，防恢复复活）。
      await syncCandidateSetBlocksAfterConfirm();
      showWriteSuccess('任务候选已写入任务管理');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '任务保存失败'),
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmTaskUpdate = async (index: number) => {
    const candidate = parseResult?.parsed.taskUpdates?.[index];
    const taskId = candidate?.selectedTaskId?.trim();
    if (!candidate || !taskId) {
      return;
    }

    if (!beginConfirmAction(`task-update:${index}`)) {
      return;
    }
    try {
      const result = await confirmTaskUpdateCandidate(candidate, {
        taskId,
      });
      // P4-S5：确认成功后移除池中同实体候选（任务改候选项与同名任务候选都已被消费）。
      removePoolCandidatesByEntity(
        'taskUpdates',
        candidate.targetHint ?? candidate.title ?? '',
      );
      removePoolCandidatesByEntity('tasks', candidate.targetHint ?? '');
      applyAvailableTasks(result.tasks);
      updateParsedPayload((current) => ({
        ...current,
        taskUpdates: (current.taskUpdates ?? []).filter((_, candidateIndex) => candidateIndex !== index),
      }), (current) => ({
        ...current,
        taskUpdateIds: current.taskUpdateIds.filter((_, candidateIndex) => candidateIndex !== index),
      }));
      showWriteSuccess('已把调整候选应用到已有任务');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '任务更新失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmProjectProgress = async (index: number) => {
    const candidate = parseResult?.parsed.projectProgressCandidates?.[index];
    const taskId = candidate?.selectedTaskId?.trim();
    const requiresValue = candidate?.mode === 'delta' || candidate?.mode === 'absolute';

    if (
      !candidate
      || !taskId
      || (requiresValue && (typeof candidate.value !== 'number' || !Number.isFinite(candidate.value)))
    ) {
      return;
    }

    if (!beginConfirmAction(`project-progress:${index}`)) {
      return;
    }

    try {
      const result = await confirmProjectProgressCandidate(candidate, {
        taskId,
        defaultDate: effectiveActiveDate,
        source: projectProgressWriteSource,
      });
      applyAvailableTasks(result.tasks);
      updateParsedPayload((current) => ({
        ...current,
        projectProgressCandidates: (current.projectProgressCandidates ?? []).filter(
          (_, candidateIndex) => candidateIndex !== index,
        ),
      }), (current) => ({
        ...current,
        projectProgressIds: current.projectProgressIds.filter(
          (_, candidateIndex) => candidateIndex !== index,
        ),
      }));
      showWriteSuccess(
        result.reopened ? '项目进度已写入，项目已重新打开' : '项目进度候选已写入项目进度',
      );
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '项目进度写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmDailySummary = async () => {
    const draft = parseResult?.parsed.dailySummaryDraft;
    const appendText = draft?.appendText?.trim() ?? '';
    const hasVisibilityChange = draft?.showInLibrary === true || draft?.showInLibrary === false;
    if (!draft || (!appendText && !hasVisibilityChange)) {
      return;
    }

    if (!beginConfirmAction('daily-summary')) {
      return;
    }
    try {
      await appendDailySummaryDraft({
        date: effectiveActiveDate,
        appendText,
        // 2026-11-12 可见性一致性：showInLibrary 只控制空日记的可见性标记；
        // 有内容草稿始终展示在日记库，传 undefined 沿用目标日记现状。
        showInLibrary: appendText ? undefined : draft.showInLibrary,
      });
      updateParsedPayload((current) => ({
        ...current,
        dailySummaryDraft: null,
      }));
      showWriteSuccess('今日总结草稿已写入每日总结');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '今日总结写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmWeeklyReview = async () => {
    const draft = parseResult?.parsed.weeklyReviewDraft;
    const normalizedDraft = draft
      ? {
        contentAppend: draft.contentAppend?.trim() ?? '',
        nextWeekPlanAppend: draft.nextWeekPlanAppend?.trim() ?? '',
        weekTarget: draft.weekTarget,
      }
      : null;
    if (!normalizedDraft || (!normalizedDraft.contentAppend && !normalizedDraft.nextWeekPlanAppend)) {
      return;
    }

    if (!beginConfirmAction('weekly-review')) {
      return;
    }
    try {
      const targetIsLastWeek = normalizedDraft.weekTarget === 'previous';
      const targetWeekRange = shiftWeekRange(effectiveWeekRange, targetIsLastWeek ? -1 : 0);
      await confirmWeeklyReviewDraft({
        startDate: targetWeekRange.start,
        endDate: targetWeekRange.end,
        draft: {
          contentAppend: normalizedDraft.contentAppend,
          nextWeekPlanAppend: normalizedDraft.nextWeekPlanAppend,
        },
      });
      updateParsedPayload((current) => ({
        ...current,
        weeklyReviewDraft: null,
      }));
      showWriteSuccess(targetIsLastWeek ? '周回顾草稿已写入上周记录' : '周回顾草稿已写入当前周记录');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '周回顾写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmFocus = async (index: number) => {
    const candidate = parseResult?.parsed.focusCandidates[index];
    if (!candidate) {
      return;
    }

    if (!beginConfirmAction(`focus:${index}`)) {
      return;
    }
    try {
      const result = await confirmFocusCandidate(candidate, {
        defaultDate: effectiveActiveDate,
      });
      applyAvailableTasks(result.tasks);
      applyAvailableHabits(result.habits);
      updateParsedPayload((current) => ({
        ...current,
        focusCandidates: current.focusCandidates.filter((_, itemIndex) => itemIndex !== index),
      }), (current) => ({
        ...current,
        focusIds: current.focusIds.filter((_, itemIndex) => itemIndex !== index),
      }));
      showWriteSuccess('专注补记候选已写入专注记录');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '专注记录写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmSleep = async () => {
    if (!allowWellnessWrites) {
      return;
    }

    const candidate = parseResult?.parsed.sleepCandidate;
    if (!candidate?.bedtime || !candidate.wakeTime) {
      return;
    }

    if (!beginConfirmAction('sleep')) {
      return;
    }
    try {
      await confirmSleepCandidate(candidate, {
        defaultDate: effectiveActiveDate,
      });
      updateParsedPayload((current) => ({
        ...current,
        sleepCandidate: null,
      }));
      showWriteSuccess('睡眠候选已写入睡眠记录');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '睡眠记录写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmHabitRecord = async (index: number) => {
    const candidate = parseResult?.parsed.habitRecordCandidates[index];
    if (!candidate) {
      return;
    }

    if (!beginConfirmAction(`habit-record:${index}`)) {
      return;
    }
    try {
      await confirmHabitRecordCandidate(candidate, {
        defaultDate: effectiveActiveDate,
      });
      updateParsedPayload((current) => ({
        ...current,
        habitRecordCandidates: current.habitRecordCandidates.filter(
          (_, itemIndex) => itemIndex !== index,
        ),
      }), (current) => ({
        ...current,
        habitRecordIds: current.habitRecordIds.filter((_, itemIndex) => itemIndex !== index),
      }));
      showWriteSuccess('习惯打卡候选已写入习惯记录');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '习惯打卡写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmHabit = async (index: number) => {
    const candidate = parseResult?.parsed.habitCandidates[index];
    if (!candidate) {
      return;
    }

    if (!beginConfirmAction(`habit:${index}`)) {
      return;
    }
    try {
      const result = await confirmHabitCandidate(candidate, {
        defaultDate: effectiveActiveDate,
      });
      applyAvailableHabits(result.habits);
      updateParsedPayload((current) => ({
        ...current,
        habitCandidates: current.habitCandidates.filter((_, itemIndex) => itemIndex !== index),
      }), (current) => ({
        ...current,
        habitIds: current.habitIds.filter((_, itemIndex) => itemIndex !== index),
      }));
      showWriteSuccess(candidate.initialRecord ? '新习惯候选已创建并完成首条打卡' : '新习惯候选已创建');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '习惯创建失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmDiet = async (index: number) => {
    if (!allowWellnessWrites) {
      return;
    }

    const candidate = parseResult?.parsed.dietCandidates[index];
    if (!candidate || !candidate.name.trim()) {
      return;
    }

    if (!beginConfirmAction(`diet:${index}`)) {
      return;
    }
    try {
      await confirmDietCandidate(candidate, {
        defaultDate: effectiveActiveDate,
      });
      updateParsedPayload((current) => ({
        ...current,
        dietCandidates: current.dietCandidates.filter((_, itemIndex) => itemIndex !== index),
      }), (current) => ({
        ...current,
        dietIds: current.dietIds.filter((_, itemIndex) => itemIndex !== index),
      }));
      showWriteSuccess('饮食候选已写入饮食记录');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '饮食记录写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleConfirmWater = async () => {
    if (!allowWellnessWrites) {
      return;
    }

    const candidate = parseResult?.parsed.waterCandidate;
    if (!candidate || (!candidate.goal && candidate.intakes.length === 0)) {
      return;
    }

    if (!beginConfirmAction('water')) {
      return;
    }
    try {
      await confirmWaterCandidate(candidate, {
        defaultDate: effectiveActiveDate,
        defaultGoal: settings?.diet.dailyWaterGoal,
      });
      updateParsedPayload((current) => ({
        ...current,
        waterCandidate: null,
      }));
      showWriteSuccess('饮水候选已写入饮水记录');
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '饮水记录写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleDismissTask = (index: number) => {
    dismissByStableId(candidateUiMetaRef.current.taskIds, index, () => {
      updateParsedPayload((current) => ({
        ...current,
        tasks: current.tasks.filter((_, taskIndex) => taskIndex !== index),
      }), (current) => ({
        ...current,
        taskIds: current.taskIds.filter((_, taskIndex) => taskIndex !== index),
      }));
    });
  };

  const handleDismissTaskUpdate = (index: number) => {
    dismissByStableId(candidateUiMetaRef.current.taskUpdateIds, index, () => {
      updateParsedPayload((current) => ({
        ...current,
        taskUpdates: (current.taskUpdates ?? []).filter((_, candidateIndex) => candidateIndex !== index),
      }), (current) => ({
        ...current,
        taskUpdateIds: current.taskUpdateIds.filter((_, candidateIndex) => candidateIndex !== index),
      }));
    });
  };

  const handleDismissDailySummary = () => {
    if (isDismissBlocked()) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      dailySummaryDraft: null,
    }));
  };

  const handleDismissWeeklyReview = () => {
    if (isDismissBlocked()) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      weeklyReviewDraft: null,
    }));
  };

  const handleDismissSleep = () => {
    if (isDismissBlocked()) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      sleepCandidate: null,
    }));
  };

  const handleDismissFocus = (index: number) => {
    dismissByStableId(candidateUiMetaRef.current.focusIds, index, () => {
      updateParsedPayload((current) => ({
        ...current,
        focusCandidates: current.focusCandidates.filter((_, itemIndex) => itemIndex !== index),
      }), (current) => ({
        ...current,
        focusIds: current.focusIds.filter((_, itemIndex) => itemIndex !== index),
      }));
    });
  };

  const handleDismissDiet = (index: number) => {
    dismissByStableId(candidateUiMetaRef.current.dietIds, index, () => {
      updateParsedPayload((current) => ({
        ...current,
        dietCandidates: current.dietCandidates.filter((_, itemIndex) => itemIndex !== index),
      }), (current) => ({
        ...current,
        dietIds: current.dietIds.filter((_, itemIndex) => itemIndex !== index),
      }));
    });
  };

  const handleDismissWater = () => {
    if (isDismissBlocked()) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      waterCandidate: null,
    }));
  };

  const handleDismissHabitRecord = (index: number) => {
    dismissByStableId(candidateUiMetaRef.current.habitRecordIds, index, () => {
      updateParsedPayload((current) => ({
        ...current,
        habitRecordCandidates: current.habitRecordCandidates.filter((_, itemIndex) => itemIndex !== index),
      }), (current) => ({
        ...current,
        habitRecordIds: current.habitRecordIds.filter((_, itemIndex) => itemIndex !== index),
      }));
    });
  };

  const handleDismissHabit = (index: number) => {
    dismissByStableId(candidateUiMetaRef.current.habitIds, index, () => {
      updateParsedPayload((current) => ({
        ...current,
        habitCandidates: current.habitCandidates.filter((_, itemIndex) => itemIndex !== index),
      }), (current) => ({
        ...current,
        habitIds: current.habitIds.filter((_, itemIndex) => itemIndex !== index),
      }));
    });
  };

  const handleTaskChange = (
    index: number,
    patch: Partial<AIAssistantParsePayload['tasks'][number]>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      tasks: current.tasks.map((task, taskIndex) => (taskIndex === index ? { ...task, ...patch } : task)),
    }));
  };

  const handleTaskUpdateChange = (
    index: number,
    patch: Partial<NonNullable<AIAssistantParsePayload['taskUpdates']>[number]>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      taskUpdates: (current.taskUpdates ?? []).map((candidate, candidateIndex) => (
        candidateIndex === index ? { ...candidate, ...patch } : candidate
      )),
    }));
  };

  const handleProjectProgressChange = (
    index: number,
    patch: Partial<NonNullable<AIAssistantParsePayload['projectProgressCandidates']>[number]>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      projectProgressCandidates: (current.projectProgressCandidates ?? []).map(
        (candidate, candidateIndex) => (
          candidateIndex === index ? { ...candidate, ...patch } : candidate
        ),
      ),
    }));
  };

  const handleDismissProjectProgress = (index: number) => {
    dismissByStableId(candidateUiMetaRef.current.projectProgressIds, index, () => {
      updateParsedPayload((current) => ({
        ...current,
        projectProgressCandidates: (current.projectProgressCandidates ?? []).filter(
          (_, candidateIndex) => candidateIndex !== index,
        ),
      }), (current) => ({
        ...current,
        projectProgressIds: current.projectProgressIds.filter((_, candidateIndex) => candidateIndex !== index),
      }));
    });
  };

  const handleDailySummaryChange = (
    patch: Partial<NonNullable<AIAssistantParsePayload['dailySummaryDraft']>>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      dailySummaryDraft: {
        ...(current.dailySummaryDraft ?? { appendText: '' }),
        ...patch,
      },
    }));
  };

  const handleWeeklyReviewChange = (
    patch: Partial<NonNullable<AIAssistantParsePayload['weeklyReviewDraft']>>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      weeklyReviewDraft: {
        ...(current.weeklyReviewDraft ?? {}),
        ...patch,
      },
    }));
  };

  const handleSleepChange = (
    patch: Partial<NonNullable<AIAssistantParsePayload['sleepCandidate']>>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      sleepCandidate: {
        ...(current.sleepCandidate ?? {}),
        ...patch,
      },
    }));
  };

  const handleFocusChange = (
    index: number,
    patch: Partial<AIAssistantParsePayload['focusCandidates'][number]>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      focusCandidates: current.focusCandidates.map((candidate, itemIndex) => (
        itemIndex === index ? { ...candidate, ...patch } : candidate
      )),
    }));
  };

  const handleDietChange = (
    index: number,
    patch: Partial<AIAssistantParsePayload['dietCandidates'][number]>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      dietCandidates: current.dietCandidates.map((candidate, itemIndex) => (
        itemIndex === index ? { ...candidate, ...patch } : candidate
      )),
    }));
  };

  const handleWaterChange = (
    patch: Partial<NonNullable<AIAssistantParsePayload['waterCandidate']>>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      waterCandidate: {
        ...(current.waterCandidate ?? { intakes: [] }),
        ...patch,
      },
    }));
  };

  const handleWaterIntakeChange = (
    index: number,
    patch: Partial<NonNullable<AIAssistantParsePayload['waterCandidate']>['intakes'][number]>,
  ) => {
    updateParsedPayload((current) => {
      if (!current.waterCandidate) {
        return current;
      }

      return {
        ...current,
        waterCandidate: {
          ...current.waterCandidate,
          intakes: current.waterCandidate.intakes.map((intake, intakeIndex) => (
            intakeIndex === index ? { ...intake, ...patch } : intake
          )),
        },
      };
    });
  };

  const handleHabitRecordChange = (
    index: number,
    patch: Partial<AIAssistantParsePayload['habitRecordCandidates'][number]>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      habitRecordCandidates: current.habitRecordCandidates.map((candidate, itemIndex) => (
        itemIndex === index ? { ...candidate, ...patch } : candidate
      )),
    }));
  };

  const handleHabitChange = (
    index: number,
    patch: Partial<AIAssistantParsePayload['habitCandidates'][number]>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      habitCandidates: current.habitCandidates.map((candidate, itemIndex) => (
        itemIndex === index ? { ...candidate, ...patch } : candidate
      )),
    }));
  };

  const handleHabitInitialRecordChange = (
    index: number,
    patch: Partial<NonNullable<AIAssistantParsePayload['habitCandidates'][number]['initialRecord']>>,
  ) => {
    updateParsedPayload((current) => ({
      ...current,
      habitCandidates: current.habitCandidates.map((candidate, itemIndex) => (
        itemIndex === index
          ? {
            ...candidate,
            initialRecord: {
              ...(candidate.initialRecord ?? {}),
              ...patch,
            },
          }
          : candidate
      )),
    }));
  };

  const handleAddWaterIntake = () => {
    updateParsedPayload((current) => {
      if (!current.waterCandidate) {
        return current;
      }

      return {
        ...current,
        waterCandidate: {
          ...current.waterCandidate,
          intakes: [
            ...current.waterCandidate.intakes,
            { amount: 0 },
          ],
        },
      };
    }, (current) => ({
      ...current,
      waterIntakeIds: [...current.waterIntakeIds, createUiId('water-intake')],
    }));
  };

  const handleRemoveWaterIntake = (index: number) => {
    dismissByStableId(candidateUiMetaRef.current.waterIntakeIds, index, () => {
      updateParsedPayload((current) => {
        if (!current.waterCandidate) {
          return current;
        }

        return {
          ...current,
          waterCandidate: {
            ...current.waterCandidate,
            intakes: current.waterCandidate.intakes.filter((_, intakeIndex) => intakeIndex !== index),
          },
        };
      }, (current) => ({
        ...current,
        waterIntakeIds: current.waterIntakeIds.filter((_, intakeIndex) => intakeIndex !== index),
      }));
    });
  };

  return {
    syncCandidateSetBlocksAfterConfirm,
    handleConfirmAllCandidates,
    handleIgnoreAllCandidates,
    handleUndoLatestAutoAction,
    handleClearParseWorkspace,
    runParse,
    handleRetryParse,
    handleConfirmTask,
    handleConfirmTaskUpdate,
    handleConfirmProjectProgress,
    handleConfirmDailySummary,
    handleConfirmWeeklyReview,
    handleConfirmFocus,
    handleConfirmSleep,
    handleConfirmHabitRecord,
    handleConfirmHabit,
    handleConfirmDiet,
    handleConfirmWater,
    handleDismissTask,
    handleDismissTaskUpdate,
    handleDismissDailySummary,
    handleDismissWeeklyReview,
    handleDismissSleep,
    handleDismissFocus,
    handleDismissDiet,
    handleDismissWater,
    handleDismissHabitRecord,
    handleDismissHabit,
    handleTaskChange,
    handleTaskUpdateChange,
    handleProjectProgressChange,
    handleDismissProjectProgress,
    handleDailySummaryChange,
    handleWeeklyReviewChange,
    handleSleepChange,
    handleFocusChange,
    handleDietChange,
    handleWaterChange,
    handleWaterIntakeChange,
    handleHabitRecordChange,
    handleHabitChange,
    handleHabitInitialRecordChange,
    handleAddWaterIntake,
    handleRemoveWaterIntake,
  };
}
