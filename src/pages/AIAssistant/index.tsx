import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Card, Col, Input, Row, Space, Tag, Typography } from 'antd';
import { ChatShell } from '../../components/AIAssistant/ChatShell';
import type {
  AIChatTurnStreamHandle,
  AIInspectorSelection,
} from '../../components/AIAssistant/useAIChatController';
import { ChatMessageList } from '../../components/AIAssistant/ChatMessageList';
import { ClarificationDock } from '../../components/AIAssistant/ClarificationDock';
import type { ChatClarificationStatusByQuestionId } from '../../components/AIAssistant/chatCards';
import { ComposerBar } from '../../components/AIAssistant/ComposerBar';
import { ConversationSidebar } from '../../components/AIAssistant/ConversationSidebar';
import { InspectorPanel } from '../../components/AIAssistant/InspectorPanel';
import { ChatInfoBar } from '../../components/AIAssistant/ChatInfoBar';
import {
  BookIcon,
  HistoryIcon,
  MoonIcon,
  PanelLeftIcon,
  PenLineIcon,
} from '../../components/AIAssistant/aiWorkbenchIcons';
import {
  deriveConversationTitle,
  readAIChatActiveSessionId,
  readAIChatSidebarCollapsed,
  writeAIChatActiveSessionId,
  writeAIChatSidebarCollapsed,
} from '../../components/AIAssistant/conversationSidebarUtils';
import { ReflectionConsentModal } from '../../components/AIAssistant/ReflectionConsentModal';
import CandidateCards from '../../components/AIAssistant/CandidateCards';
import { useAIChatController } from '../../components/AIAssistant/useAIChatController';
import { useAIChatModelOptions } from '../../components/AIAssistant/useAIChatModelOptions';
import { mergeAIModelOptions } from '../../components/AIAssistant/modelSelectUtils';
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
} from '../../commands/aiAssistant';
import {
  activateMemoryCard,
  archiveMemoryCard,
  confirmMemoryDraft,
  deleteMemoryCard,
  saveMemoryDraftAsPending,
  touchMemoryCardUsage,
  updateMemoryCard,
} from '../../commands/aiMemory';
import { aiMemoryRepository } from '../../repositories/aiMemoryRepository';
import { aiChatRepository } from '../../repositories/aiChatRepository';
import { taskRepository } from '../../repositories/taskRepository';
import { getDB } from '../../services/db';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';
import { showGlobalToast } from '../../services/globalToast';
import {
  buildAIAssistantContextPack,
  searchAIAssistantContextPack,
} from '../../services/aiAssistantContextPack';
import {
  buildAIAssistantAutoActionPlan,
  executeAIAssistantAutoActionPlan,
  undoAIAssistantAutoAction,
  type AIAssistantAutoActionExecutionHistoryItem,
  type AIAssistantUndoableAutoAction,
} from '../../services/aiAssistantAutoActions';
import { aiClientService } from '../../services/aiClient';
import {
  runAIChatTurn,
  WEB_SEARCH_CONSENT_CLARIFICATION_ID,
  WEEKLY_REFLECTION_COMMAND_TEXT,
  type RunAIChatTurnInput,
} from '../../services/aiChatOrchestrator';
import {
  executeAIActionProposal,
  undoAIActionExecution,
} from '../../services/aiActionExecutor';
import {
  applyReflectionProposalConfirmed,
  applyReflectionProposalRejected,
  applyReflectionProposalUndone,
  isReflectionProposalId,
  parseReflectionLetterId,
} from '../../services/reflectionActionBridge';
import { resolveReflectionWindow } from '../../services/reflectionWindow';
import { buildWeeklyReflectionPack } from '../../services/weeklyReflectionPack';
import {
  listActiveReflectionLetters,
  saveReflectionLetter,
} from '../../commands/reflectionLetters';
import { resolveAIToolCapabilityBadges } from '../../services/aiToolCapabilityState';
import {
  buildRecentWellnessDigest,
  resolveWellnessActiveDate,
} from '../../services/wellnessTrends';
import { formatIsoDateLocal } from '../../utils/dateFormatting';
import { createEmptyAIAssistantParsePayload } from '../../shared/ai/schemas';
import { normalizeAIReasoningEffort } from '../../shared/ai/modelRuntimeSettings';
import { buildPendingCandidateRefs, mergePendingCandidateRefs } from '../../services/aiChat/pendingCandidateCarryOver';
import { doesAIValidationMatchConfig } from '../../services/aiConnectionValidation';
import { getAIAssistantEntrySourceUi } from '../../shared/ai/entrySourceUi';
import { getAIProviderPreset } from '../../shared/ai/providerPresets';
import {
  AI_SECRET_STATUS_CHANGED_EVENT,
  aiSecretStore,
} from '../../services/aiSecretStore';
import { readSettingsSnapshot } from '../../services/settingsSnapshot';
import {
  getDefaultTaskColorFromSettings,
  getFallbackTaskQuadrant,
  getFallbackTaskScene,
  getFallbackTaskStatus,
  inferTaskSceneFromText,
  normalizeAIAssistantTaskScene,
} from '../../shared/taskDefaults';
import {
  clearLocalAIAssistantDraft,
  getLocalAIAssistantDraftScopeKey,
  readLocalAIAssistantDraft,
  writeLocalAIAssistantDraft,
  type AIAssistantLocalDraftSnapshot,
} from '../../services/aiAssistantDraftStorage';
import type { AISecretStatus } from '../../shared/ai/providerTypes';
import type {
  AIAssistantCoachResponse,
  AIAssistantCitation,
  AIAssistantDefaultToolState,
  AIAssistantEntryContext,
  AIAssistantLaunchIntent,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIAssistantRecallResult,
  AIAssistantSurfaceMode,
  AIAssistantTaskCandidate,
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
  AIChatPendingCandidateRef,
  AIChatSession,
  AIClarificationState,
  AIFreeformChatHistoryEntry,
  AIModelReasoningEffort,
  AIModelRuntimeSettings,
  AIMemoryCard,
  AIToolCallTrace,
  WeeklyReflectionPack,
} from '../../types/ai';
import type { AppSettings, Habit, ProgressRecord, ReflectionLetter, Task } from '../../types';
import { isActiveHabit } from '../../utils/syncFilters';
import '../../styles/ai-workbench-tokens.css';
import './index.css';

const { Paragraph, Text, Title } = Typography;

/** 自由对话兜底携带的会话历史上限（与主进程 normalizeHistory 的截断保持同量级）。 */
const MAX_CHAT_HISTORY_ENTRIES = 12;

export interface AIAssistantPageProps {
  surfaceMode?: AIAssistantSurfaceMode;
  onOpenSettings?: () => void;
  onReturnToSource?: (entryContext?: AIAssistantEntryContext | null) => void;
  entryContext?: AIAssistantEntryContext | null;
}

interface ClarificationThreadState {
  baseInput: string;
  followUps: string[];
}

interface CandidateUiMeta {
  taskIds: string[];
  taskUpdateIds: string[];
  projectProgressIds: string[];
  focusIds: string[];
  dietIds: string[];
  habitRecordIds: string[];
  habitIds: string[];
  waterIntakeIds: string[];
}

type ClarificationSelectionState = Record<string, string[]>;

type MemorySectionKey = 'active' | 'pending' | 'archived';
type MemoryFilterKey = 'all' | MemorySectionKey;
type WorkingDraftSnapshot = Pick<
  AIAssistantLocalDraftSnapshot,
  | 'input'
  | 'followUpInput'
  | 'clarificationThread'
  | 'clarificationSelections'
  | 'parseResult'
  | 'recallQuery'
  | 'recallResult'
  | 'coachInput'
  | 'coachResult'
  | 'chatComposerText'
  | 'chatInspectorOpen'
  | 'chatInspectorSelection'
>;

const EMPTY_CLARIFICATION_THREAD: ClarificationThreadState = {
  baseInput: '',
  followUps: [],
};

const EMPTY_CANDIDATE_UI_META: CandidateUiMeta = {
  taskIds: [],
  taskUpdateIds: [],
  projectProgressIds: [],
  focusIds: [],
  dietIds: [],
  habitRecordIds: [],
  habitIds: [],
  waterIntakeIds: [],
};

const MEMORY_STATUS_META: Record<
  AIMemoryCard['status'],
  { label: string; color: string }
> = {
  pending: { label: '待确认', color: 'orange' },
  active: { label: '已确认', color: 'green' },
  archived: { label: '已归档', color: 'default' },
};

const MEMORY_KIND_LABELS: Record<AIMemoryCard['kind'], string> = {
  preference: '偏好习惯',
  routine: '作息规律',
  long_term_goal: '长期目标',
  academic_context: '学业背景',
  recurring_blocker: '反复卡点',
  effective_method: '有效方法',
  stable_constraint: '稳定限制',
};

const MEMORY_RISK_META: Record<AIMemoryCard['riskLevel'], { label: string; color: string }> = {
  low: { label: '低风险', color: 'green' },
  medium: { label: '中风险', color: 'orange' },
  high: { label: '高风险', color: 'red' },
};

const RECALL_CONFIDENCE_META = {
  high: { label: '高可信', color: 'green' },
  medium: { label: '中可信', color: 'blue' },
  low: { label: '低可信', color: 'orange' },
} satisfies Record<NonNullable<AIAssistantRecallResult['summary']>['confidence'], {
  label: string;
  color: string;
}>;

const RECALL_DOMINANT_SOURCE_ALERT_META = {
  mixed: { type: 'success', message: '已确认记忆与历史记录交叉支撑' },
  'confirmed-memory': { type: 'success', message: '当前回答主要来自已确认记忆' },
  'history-only': { type: 'warning', message: '当前回答仅基于历史记录推断' },
  none: { type: 'info', message: '当前没有找到可用回看依据' },
} satisfies Record<NonNullable<AIAssistantRecallResult['summary']>['dominantSource'], {
  type: 'success' | 'warning' | 'info';
  message: string;
}>;

const EVIDENCE_SOURCE_TYPE_LABELS = {
  memory: '已确认记忆',
  task: '任务',
  journal: '日记录',
  weeklyReview: '周回顾',
  sleepRecord: '睡眠记录',
  dietRecord: '饮食记录',
  waterRecord: '饮水记录',
  course: '课程',
  wellness: '健康记录',
  habit: '习惯',
  focus: '专注',
  semester: '学期',
  countdown: '倒计时',
  systemSummary: '系统摘要',
  web: '网页来源',
} satisfies Record<AIAssistantRecallResult['matchedEvidence'][number]['sourceType'], string>;

const RECALL_INPUT_PLACEHOLDER = '例如：我上周是怎么安排课程复习的？';
const COACH_INPUT_PLACEHOLDER = '例如：帮我围绕下周课程和学习任务，排一下复习推进顺序。';
const PENDING_MEMORY_HINT = '待确认记忆不会直接作为已确认事实使用';

/** 对话输入区快捷指令（模块常量：引用稳定，ComposerBar memo 命中前提之一）。 */
const CHAT_COMPOSER_QUICK_PHRASES = ['本周复盘', '学业陪跑'];

/**
 * 历史页签执行 kind 映射（侧边栏#1）：按 execution.commandName 前缀归类到
 * 自动动作历史条目 kind，缺省按任务状态变更处理。
 */
const EXECUTION_HISTORY_KIND_RULES: ReadonlyArray<{
  match: (commandName: string) => boolean;
  kind: AIAssistantUndoableAutoAction['kind'];
}> = [
  { match: (commandName) => commandName === 'journal.appendDailySummary', kind: 'daily-summary-append' },
  { match: (commandName) => commandName.startsWith('weeklyReview.'), kind: 'weekly-review-append' },
  { match: (commandName) => commandName.startsWith('task.'), kind: 'task-status-update' },
];

const resolveExecutionHistoryKind = (commandName: string): AIAssistantUndoableAutoAction['kind'] =>
  EXECUTION_HISTORY_KIND_RULES.find((rule) => rule.match(commandName))?.kind
    ?? 'task-status-update';

const isClarificationThreadEmpty = (thread: ClarificationThreadState): boolean =>
  !thread.baseInput.trim() && thread.followUps.length === 0;

const isClarificationSelectionEmpty = (
  selections: ClarificationSelectionState,
): boolean => Object.values(selections).every((selectedOptionIds) => selectedOptionIds.length === 0);

const normalizeDraftText = (value?: string | null): string => value?.trim() ?? '';

const resolveEntryDraftBaseline = (
  entryContext?: AIAssistantEntryContext | null,
): { intent: AIAssistantLaunchIntent; text: string } | null => {
  if (!entryContext || entryContext.source === 'ai-assistant') {
    return null;
  }

  const normalizedSuggestedInput = normalizeDraftText(entryContext.suggestedInput);
  if (!normalizedSuggestedInput) {
    return null;
  }

  return {
    intent: entryContext.initialIntent ?? 'parse',
    text: normalizedSuggestedInput,
  };
};

const hasClarificationThreadDraftContent = (
  thread: ClarificationThreadState,
  entryContext?: AIAssistantEntryContext | null,
): boolean => {
  if (thread.followUps.length > 0) {
    return true;
  }

  const normalizedBaseInput = normalizeDraftText(thread.baseInput);
  if (!normalizedBaseInput) {
    return false;
  }

  const baseline = resolveEntryDraftBaseline(entryContext);
  return !(baseline?.intent === 'parse' && normalizedBaseInput === baseline.text);
};

const hasMeaningfulWorkingDraftContent = (
  draft: WorkingDraftSnapshot,
  entryContext?: AIAssistantEntryContext | null,
): boolean => {
  const baseline = resolveEntryDraftBaseline(entryContext);
  const normalizedInput = normalizeDraftText(draft.input);
  const normalizedRecallQuery = normalizeDraftText(draft.recallQuery);
  const normalizedCoachInput = normalizeDraftText(draft.coachInput);
  const normalizedChatComposerText = normalizeDraftText(draft.chatComposerText);
  const hasParseInput = Boolean(
    normalizedInput
    && !(baseline?.intent === 'parse' && normalizedInput === baseline.text),
  );
  const hasRecallInput = Boolean(
    normalizedRecallQuery
    && !(baseline?.intent === 'recall' && normalizedRecallQuery === baseline.text),
  );
  const hasCoachInput = Boolean(
    normalizedCoachInput
    && !(baseline?.intent === 'coach' && normalizedCoachInput === baseline.text),
  );
  const hasChatComposerInput = Boolean(
    normalizedChatComposerText
    && normalizedChatComposerText !== normalizedInput
    && !(baseline && normalizedChatComposerText === baseline.text),
  );

  return (
    hasParseInput
    || hasChatComposerInput
    || Boolean(normalizeDraftText(draft.followUpInput))
    || hasClarificationThreadDraftContent(draft.clarificationThread, entryContext)
    || !isClarificationSelectionEmpty(draft.clarificationSelections)
    || Boolean(draft.parseResult)
    || hasRecallInput
    || Boolean(draft.recallResult)
    || hasCoachInput
    || Boolean(draft.coachResult)
  );
};

const readMeaningfulRecoverableDraft = (
  entryContext?: AIAssistantEntryContext | null,
): AIAssistantLocalDraftSnapshot | null => {
  const snapshot = readLocalAIAssistantDraft(entryContext);
  if (!snapshot) {
    return null;
  }

  if (hasMeaningfulWorkingDraftContent(snapshot, entryContext)) {
    return snapshot;
  }

  clearLocalAIAssistantDraft(entryContext);
  return null;
};

const formatDate = (date: Date): string => formatIsoDateLocal(date);

const addDays = (date: Date, days: number): Date => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

const createDateFromDateString = (value: string): Date => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return new Date();
  }

  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    12,
    0,
    0,
    0,
  );
};

const formatDateTimeLabel = (value?: string | null): string | null => {
  if (!value) {
    return null;
  }

  const normalized = value.trim();
  const match = normalized.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})/);
  if (match) {
    return `${match[1]} ${match[2]}`;
  }

  if (normalized.length >= 16) {
    return normalized.slice(0, 16).replace('T', ' ');
  }

  return normalized;
};

const getWeekRange = (date: Date): { start: string; end: string } => {
  const start = new Date(date);
  const end = new Date(date);
  const dayIndex = (date.getDay() + 6) % 7;

  start.setDate(date.getDate() - dayIndex);
  end.setDate(start.getDate() + 6);

  return {
    start: formatDate(start),
    end: formatDate(end),
  };
};

const shiftWeekRange = (
  range: { start: string; end: string },
  weekOffset: number,
): { start: string; end: string } => {
  if (weekOffset === 0) {
    return range;
  }

  const startDate = createDateFromDateString(range.start);
  startDate.setDate(startDate.getDate() + weekOffset * 7);
  const endDate = createDateFromDateString(range.end);
  endDate.setDate(endDate.getDate() + weekOffset * 7);
  return {
    start: formatDate(startDate),
    end: formatDate(endDate),
  };
};

const normalizeParsedPayload = (
  payload: Partial<AIAssistantParsePayload>,
): AIAssistantParsePayload => {
  const base = createEmptyAIAssistantParsePayload();

  return {
    ...base,
    ...payload,
    clarifications: payload.clarifications ?? base.clarifications,
    clarificationQuestions: payload.clarificationQuestions ?? base.clarificationQuestions,
    tasks: payload.tasks ?? base.tasks,
    taskUpdates: payload.taskUpdates ?? base.taskUpdates,
    projectProgressCandidates: payload.projectProgressCandidates ?? base.projectProgressCandidates,
    focusCandidates: payload.focusCandidates ?? base.focusCandidates,
    dietCandidates: payload.dietCandidates ?? base.dietCandidates,
    habitRecordCandidates: payload.habitRecordCandidates ?? base.habitRecordCandidates,
    habitCandidates: payload.habitCandidates ?? base.habitCandidates,
    waterCandidate: payload.waterCandidate
      ? {
        ...payload.waterCandidate,
        intakes: payload.waterCandidate.intakes ?? [],
      }
      : base.waterCandidate,
    memoryDrafts: payload.memoryDrafts ?? base.memoryDrafts,
  };
};

const normalizeParseResult = (
  result: AIAssistantParseResult,
  settings: Pick<AppSettings, 'general'> | null,
): AIAssistantParseResult => ({
  ...result,
  parsed: applyTaskDefaultsToPayload(normalizeParsedPayload(result.parsed), settings),
});

const normalizeTaskCandidateText = (value?: string): string =>
  (value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();

const inferFallbackTaskScene = (
  candidate: Pick<AIAssistantParsePayload['tasks'][number], 'title' | 'description' | 'scene'>,
): NonNullable<AIAssistantParsePayload['tasks'][number]['scene']> => {
  return normalizeAIAssistantTaskScene(candidate.scene)
    ?? inferTaskSceneFromText(candidate.title, candidate.description)
    ?? getFallbackTaskScene();
};

const applyTaskCandidateDefaults = (
  candidate: AIAssistantParsePayload['tasks'][number],
  settings: Pick<AppSettings, 'general'> | null,
): AIAssistantParsePayload['tasks'][number] => ({
  ...candidate,
  scene: inferFallbackTaskScene(candidate),
  quadrant: candidate.quadrant ?? getFallbackTaskQuadrant(),
  status: candidate.status ?? getFallbackTaskStatus(),
  color: candidate.color?.trim() || getDefaultTaskColorFromSettings(settings),
});

const applyTaskDefaultsToPayload = (
  payload: AIAssistantParsePayload,
  settings: Pick<AppSettings, 'general'> | null,
): AIAssistantParsePayload => ({
  ...payload,
  tasks: payload.tasks.map((candidate) => applyTaskCandidateDefaults(candidate, settings)),
});

const createTaskCandidateFingerprint = (
  candidate: AIAssistantParsePayload['tasks'][number],
): string => [
  normalizeTaskCandidateText(candidate.title),
  normalizeTaskCandidateText(candidate.planDate),
  candidate.scene ?? '',
  candidate.quadrant ?? '',
  candidate.status ?? '',
  candidate.isDailyPlan ? 'daily' : 'normal',
].join('|');

const filterConfirmedTaskCandidates = (
  payload: AIAssistantParsePayload,
  confirmedTaskFingerprints: ReadonlySet<string>,
): AIAssistantParsePayload => {
  if (confirmedTaskFingerprints.size === 0 || payload.tasks.length === 0) {
    return payload;
  }

  return {
    ...payload,
    tasks: payload.tasks.filter(
      (candidate) => !confirmedTaskFingerprints.has(createTaskCandidateFingerprint(candidate)),
    ),
  };
};

const buildClarificationParseInput = (
  baseInput: string,
  followUps: string[],
): string => followUps.reduce(
  (current, followUp) => `${current}\n\n补充信息（回答上一轮追问）：\n${followUp}`,
  baseInput,
);

const filterClarificationSelections = (
  parseResult: AIAssistantParseResult | null,
  selections: ClarificationSelectionState,
): ClarificationSelectionState => {
  if (!parseResult) {
    return {};
  }

  const clarificationQuestions = parseResult.parsed.clarificationQuestions ?? [];

  return Object.fromEntries(
    clarificationQuestions.flatMap((question) => {
      const validOptionIds = new Set(question.options.map((option) => option.id));
      const selectedOptionIds = (selections[question.id] ?? [])
        .map((optionId) => optionId.trim())
        .filter(Boolean)
        .filter((optionId, index, array) => array.indexOf(optionId) === index)
        .filter((optionId) => validOptionIds.has(optionId));
      const normalizedSelectedOptionIds = question.selectionMode === 'single'
        ? selectedOptionIds.slice(0, 1)
        : selectedOptionIds;

      return normalizedSelectedOptionIds.length > 0
        ? [[question.id, normalizedSelectedOptionIds] as const]
        : [];
    }),
  );
};

const buildStructuredClarificationFollowUp = (
  parseResult: NonNullable<AIAssistantParseResult>,
  clarificationSelections: ClarificationSelectionState,
  followUpInput: string,
): string => {
  const normalizedSelections = filterClarificationSelections(parseResult, clarificationSelections);
  const clarificationQuestions = parseResult.parsed.clarificationQuestions ?? [];
  const structuredQuestionBlocks = clarificationQuestions.flatMap((question) => {
    const selectedOptionIds = normalizedSelections[question.id] ?? [];
    if (selectedOptionIds.length === 0) {
      return [];
    }

    const selectedOptions = question.options.filter((option) => selectedOptionIds.includes(option.id));
    if (selectedOptions.length === 0) {
      return [];
    }

    return [[
      `\u95ee\u9898\uff1a${question.question}`,
      `\u5df2\u9009\uff1a${selectedOptions.map((option) => option.label).join('\u3001')}`,
      ...selectedOptions.map((option) => `\u89e3\u6790\u63d0\u793a\uff1a${option.contextAppend}`),
    ].join('\n')];
  });
  const sections: string[] = [];

  if (structuredQuestionBlocks.length > 0) {
    sections.push(`\u8865\u5145\u4fe1\u606f\uff08\u7ed3\u6784\u5316\u6f84\u6e05\uff09\uff1a\n${structuredQuestionBlocks.join('\n\n')}`);
  }

  const trimmedFollowUp = followUpInput.trim();
  if (trimmedFollowUp) {
    sections.push(`\u8865\u5145\u4fe1\u606f\uff08\u81ea\u7531\u8865\u5145\uff09\uff1a\n\u8865\u5145\u8bf4\u660e\uff1a${trimmedFollowUp}`);
  }

  return sections.join('\n\n');
};

const cloneEntryContext = (
  value?: AIAssistantEntryContext | null,
): AIAssistantEntryContext | null => (value ? { ...value } : null);

const AI_CHAT_SESSION_ID_PREFIX = 'ai-chat-session';

const DEFAULT_CHAT_TOOL_STATE: AIAssistantDefaultToolState = {
  localRecords: true,
  webSearch: false,
  knowledgeBase: false,
  mcp: false,
};

const DEFAULT_CHAT_ENTRY_CONTEXT: AIAssistantEntryContext<'ai-assistant'> = {
  requestId: 'ai-chat-root',
  source: 'ai-assistant',
  currentPage: 'ai-assistant',
  sourceLabel: 'AI 助手',
  description: 'AI 助手',
  initialIntent: 'parse',
};

const resolveAIChatTopicKeys = (
  entryContext: AIAssistantEntryContext | null | undefined,
  activeDate: string,
): string[] => {
  const scopeKey = getLocalAIAssistantDraftScopeKey(entryContext);
  return [
    scopeKey,
    `${scopeKey}|activeDate:${activeDate}`,
  ];
};

const createAIChatSessionId = (topicKey: string): string =>
  `${AI_CHAT_SESSION_ID_PREFIX}:${topicKey.replace(/[^\w:-]+/g, '-')}`;

// 「新对话」必须用唯一 id：确定性 id 会与已持久化的 fallback 会话撞车，
// 导致新会话首条消息 upsert 到旧会话上。
const createEphemeralAIChatSessionId = (topicKey: string): string =>
  `${AI_CHAT_SESSION_ID_PREFIX}:${topicKey.replace(/[^\w:-]+/g, '-')}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

const DEFAULT_CHAT_SESSION_TITLE = 'AI 助手';

const shouldDeriveConversationTitle = (session: AIChatSession): boolean =>
  !session.title?.trim() || session.title.trim() === DEFAULT_CHAT_SESSION_TITLE;

const createTransientAIChatSession = (input: {
  topicKey: string;
  activeDate: string;
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  id?: string;
}): AIChatSession => {
  const nowIso = new Date().toISOString();
  return {
    id: input.id ?? createAIChatSessionId(input.topicKey),
    title: DEFAULT_CHAT_SESSION_TITLE,
    source: 'ai-assistant',
    topicKey: input.topicKey,
    activeDate: input.activeDate,
    runtimeSettings: input.runtimeSettings,
    toolState: input.toolState,
    createdAt: nowIso,
    updatedAt: nowIso,
    archivedAt: null,
  };
};

const normalizeChatToolState = (
  value?: Partial<AIAssistantDefaultToolState> | null,
): AIAssistantDefaultToolState => ({
  ...DEFAULT_CHAT_TOOL_STATE,
  ...(value ?? {}),
});

const normalizeChatRuntimeSettings = (
  value: AIModelRuntimeSettings | undefined,
  fallback: AIModelRuntimeSettings,
): AIModelRuntimeSettings => ({
  ...fallback,
  ...(value ?? {}),
  model: value?.model?.trim() || fallback.model,
  reasoningEffort: normalizeAIReasoningEffort(
    value?.reasoningEffort ?? fallback.reasoningEffort,
  ),
});

const selectActiveChatSession = (
  sessions: AIChatSession[],
  topicKeys: string[],
): AIChatSession | null => {
  const topicKeySet = new Set(topicKeys);
  const matchingSessions = sessions.filter((session) => (
    !session.archivedAt
    && (
      (session.topicKey && topicKeySet.has(session.topicKey))
      || (!session.topicKey && session.source === 'ai-assistant')
    )
  ));

  return matchingSessions.sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt) || right.createdAt.localeCompare(left.createdAt))[0] ?? null;
};

const replacePendingProposalMessageId = (
  proposals: AIActionProposal[],
  assistantMessageId: string,
): AIActionProposal[] => proposals.map((proposal) => (
  proposal.messageId === 'assistant-message-pending'
    ? {
        ...proposal,
        messageId: assistantMessageId,
      }
    : proposal
));

// 会话级澄清状态合并：incoming 为最新一轮产出的澄清（每轮 merge 一次，无同轮
// 二次投递路径），同 id 复现即「新一轮又问了同一问题」——incoming 覆盖旧状态，
// 让新一轮 pending 重新可答（固定 id 的星期矛盾/外搜确认与同题哈希 id 均适用）；
// 覆盖后流内旧消息的静态卡按 question.id 查状态表，回到「请在下方卡片中回答」。
const mergeChatClarificationStates = (
  current: AIClarificationState[],
  incoming: AIClarificationState[],
): AIClarificationState[] => {
  const merged = new Map(current.map((state) => [state.id, state]));
  for (const state of incoming) {
    merged.set(state.id, state);
  }

  return [...merged.values()];
};

// 会话级联网搜索授权：读取已回答的外搜确认澄清（answered + 选项）。
// 'allow-local-context' → 允许带摘要；'send-query-only' → 只发问题；其余视为未授权。
const readWebSearchConsent = (
  states: AIClarificationState[],
): RunAIChatTurnInput['webSearchConsent'] => {
  const consent = states.find(
    (state) => state.id === WEB_SEARCH_CONSENT_CLARIFICATION_ID && state.status === 'answered',
  );
  const optionId = consent?.selectedOptionIds?.[0];
  if (optionId === 'allow-local-context') {
    return 'allow-local-context';
  }
  if (optionId === 'send-query-only') {
    return 'query-only';
  }
  return undefined;
};

const createChatMessageId = (role: AIChatMessage['role']): string =>
  `ai-chat-page:${role}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

const createLocalChatTextMessage = (
  sessionId: string,
  role: AIChatMessage['role'],
  text: string,
  status: AIChatMessage['status'] = 'complete',
  errorMessage?: string,
): AIChatMessage => ({
  id: createChatMessageId(role),
  sessionId,
  role,
  createdAt: new Date().toISOString(),
  text,
  status,
  blocks: status === 'failed'
    ? [{ kind: 'warning', warnings: [text] }]
    : [{ kind: 'text', text }],
  ...(errorMessage ? { errorMessage } : {}),
});

const createFailedChatTurn = (
  sessionId: string,
  userText: string,
  failureText: string,
) => ({
  userMessage: createLocalChatTextMessage(sessionId, 'user', userText),
  assistantMessage: createLocalChatTextMessage(
    sessionId,
    'assistant',
    failureText,
    'failed',
    failureText,
  ),
});

const estimateTextTokens = (value: string): number =>
  Math.max(0, Math.ceil(value.trim().length / 2));

const AIAssistantPage: React.FC<AIAssistantPageProps> = ({
  surfaceMode = 'workbench',
  onOpenSettings,
  entryContext = null,
}) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [secretStatus, setSecretStatus] = useState<AISecretStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [availableTasks, setAvailableTasks] = useState<Task[]>([]);
  const [availableHabits, setAvailableHabits] = useState<Habit[]>([]);
  const [input, setInput] = useState('');
  const [chatModel, setChatModel] = useState('');
  // 思考强度：会话级设置，default 不发送参数（跟随服务商默认）。
  const [chatReasoningEffort, setChatReasoningEffort] =
    useState<AIModelReasoningEffort>('default');
  const [chatToolState, setChatToolState] =
    useState<AIAssistantDefaultToolState>(DEFAULT_CHAT_TOOL_STATE);
  // 聚焦信号：快捷入口预填 / 引用回填后把焦点送回输入框。
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const [activeChatSession, setActiveChatSession] = useState<AIChatSession | null>(null);
  // 会话级澄清状态留存：与 AIChatSession.clarifications 同步，跨会话切换/回答后不丢。
  const [chatClarifications, setChatClarifications] = useState<AIClarificationState[]>([]);
  // 会话侧边栏数据与折叠状态（折叠记忆存 localStorage，跨访问保持）。
  const [chatSessions, setChatSessions] = useState<AIChatSession[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(() => !readAIChatSidebarCollapsed());
  const [isParsing, setIsParsing] = useState(false);
  const [parseResult, setParseResult] = useState<AIAssistantParseResult | null>(null);
  const [clarificationThread, setClarificationThread] = useState<ClarificationThreadState>(
    EMPTY_CLARIFICATION_THREAD,
  );
  const [clarificationSelections, setClarificationSelections] = useState<ClarificationSelectionState>(
    {},
  );
  const [candidateUiMeta, setCandidateUiMeta] = useState<CandidateUiMeta>(EMPTY_CANDIDATE_UI_META);
  const [followUpInput, setFollowUpInput] = useState('');
  const [coachInput, setCoachInput] = useState('');
  const [coachResult, setCoachResult] = useState<AIAssistantCoachResponse | null>(null);
  const [coachError, setCoachError] = useState<string | null>(null);
  const [isCoaching, setIsCoaching] = useState(false);
  const [pendingActionKey, setPendingActionKey] = useState<string | null>(null);
  const [writeFeedback, setWriteFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [autoActionHistory, setAutoActionHistory] = useState<AIAssistantAutoActionExecutionHistoryItem[]>([]);
  // 侧边栏#3：持久化执行记录（aiActionExecutions 集合），刷新后历史页签仍有数据。
  const [persistedChatExecutions, setPersistedChatExecutions] = useState<AIActionExecution[]>([]);
  const [latestUndoableAction, setLatestUndoableAction] = useState<AIAssistantUndoableAutoAction | null>(null);
  const [workingEntryContext, setWorkingEntryContext] = useState<AIAssistantEntryContext | null>(
    () => cloneEntryContext(entryContext),
  );
  const [recoverableDraft, setRecoverableDraft] = useState<AIAssistantLocalDraftSnapshot | null>(
    () => readMeaningfulRecoverableDraft(entryContext),
  );
  // 正式版对话形态：未发送的对话草稿与详情栏状态在进入页面时自动恢复（旧版经手动恢复按钮）。
  const chatDraftRestoreAppliedRef = useRef(false);
  const [memoryCards, setMemoryCards] = useState<AIMemoryCard[]>([]);
  const [memoryEdits, setMemoryEdits] = useState<Record<string, {
    title: string;
    summary: string;
  }>>({});
  const [memoryFilter, setMemoryFilter] = useState<MemoryFilterKey>('all');
  const [recallQuery, setRecallQuery] = useState('');
  const [recallResult, setRecallResult] = useState<AIAssistantRecallResult | null>(null);
  const [recallError, setRecallError] = useState<string | null>(null);
  const [isRecalling, setIsRecalling] = useState(false);
  // 周复盘对话化：信件数据源（消息块渲染 + 确认链路回写后刷新）与一次性外发确认状态。
  const [reflectionLetters, setReflectionLetters] = useState<ReflectionLetter[]>([]);
  const [reflectionConsent, setReflectionConsent] = useState<{
    confirmed: boolean;
    includeJournalExcerpts: boolean;
  } | null>(null);
  const [reflectionConsentOpen, setReflectionConsentOpen] = useState(false);
  const [reflectionConsentPack, setReflectionConsentPack] = useState<WeeklyReflectionPack | null>(null);
  const [reflectionBusy, setReflectionBusy] = useState(false);
  const parseInFlightRef = useRef(false);
  const coachInFlightRef = useRef(false);
  const lastParseAttemptRef = useRef<{
    input: string;
    clarificationThread: ClarificationThreadState;
  } | null>(null);
  const nextUiIdRef = useRef(0);
  const appliedEntryRequestIdRef = useRef<string | null>(null);
  const draftScopeKeyRef = useRef(getLocalAIAssistantDraftScopeKey(entryContext));
  const confirmedTaskFingerprintsRef = useRef<Set<string>>(new Set());
  // 澄清状态的同步镜像：回答点击与回合落库在同一条异步链上分两次保存会话，
  // 闭包里的 useState 值会滞后；ref 保证 merge 恒读到最新集合。
  const chatClarificationsRef = useRef<AIClarificationState[]>([]);
  // 会话级候选池镜像（P4-S5）：回合落库时随会话保存恢复快照；state 由 controller 持有，
  // effect 同步到 ref 供异步落库链读取。
  const chatPendingCandidatesRef = useRef<AIChatPendingCandidateRef[]>([]);

  const showWriteSuccess = (text: string) => {
    setWriteFeedback(null);
    showGlobalToast({
      type: 'success',
      content: text,
      duration: 1.5,
    });
  };

  const refreshReflectionLetters = React.useCallback(async () => {
    try {
      setReflectionLetters(await listActiveReflectionLetters());
    } catch {
      setReflectionLetters([]);
    }
  }, []);

  useEffect(() => {
    void refreshReflectionLetters();
  }, [refreshReflectionLetters]);

  useEffect(() => {
    let cancelled = false;

    const loadState = async () => {
      try {
        const [nextSettings, nextSecretStatus, nextTasks, nextMemoryCards, nextSnapshot] = await Promise.all([
          readSettingsSnapshot(),
          aiSecretStore.readStatus(),
          taskRepository.readAll(),
          aiMemoryRepository.readAll(),
          getDB(),
        ]);

        if (cancelled) {
          return;
        }

        setSettings(nextSettings);
        setSecretStatus(nextSecretStatus);
        applyAvailableTasks(nextTasks);
        applyAvailableHabits(nextSnapshot.habits ?? []);
        setMemoryCards(sortMemoryCards(nextMemoryCards));
        setStatusError(null);
      } catch (error) {
        if (cancelled) {
          return;
        }

        setStatusError(
          error instanceof Error && error.message.trim()
            ? error.message
            : '无法读取当前设备的 AI 配置状态',
        );
      }
    };

    const refreshSecretStatus = async () => {
      try {
        const nextSecretStatus = await aiSecretStore.readStatus();

        if (cancelled) {
          return;
        }

        setSecretStatus(nextSecretStatus);
        setStatusError(null);
      } catch (error) {
        if (cancelled) {
          return;
        }

        setStatusError(
          error instanceof Error && error.message.trim()
            ? error.message
            : '无法读取当前设备的 AI 配置状态',
        );
      }
    };

    void loadState();

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string } | undefined;
      if (
        detail?.key === 'settings'
        || detail?.key === 'tasks'
        || detail?.key === 'habits'
        || detail?.key === 'aiMemoryCards'
      ) {
        void loadState();
      }
    };

    const handleAiSecretStatusChanged = (event: Event) => {
      const detail = (event as CustomEvent<AISecretStatus | undefined>).detail;
      if (detail) {
        setSecretStatus(detail);
        setStatusError(null);
        return;
      }

      void refreshSecretStatus();
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    window.addEventListener(
      AI_SECRET_STATUS_CHANGED_EVENT,
      handleAiSecretStatusChanged,
    );

    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
      window.removeEventListener(
        AI_SECRET_STATUS_CHANGED_EVENT,
        handleAiSecretStatusChanged,
      );
    };
  }, []);

  const aiSettings = settings?.ai;
  const providerPresetId = aiSettings?.providerPreset ?? 'openai';
  const providerPreset = getAIProviderPreset(providerPresetId);
  const normalizedBaseUrl = aiSettings?.baseUrl?.trim() ?? '';
  const normalizedModel = aiSettings?.model?.trim() ?? '';
  const lastValidation = aiSettings?.lastValidation ?? null;
  const streamingEnabled = aiSettings?.enableStreaming ?? false;
  const validationMatchesCurrentConfig = doesAIValidationMatchConfig({
    providerPreset: providerPresetId,
    baseUrl: normalizedBaseUrl,
    model: normalizedModel,
    secretVersion: secretStatus?.secretVersion,
  }, lastValidation);
  const configured = Boolean(
    secretStatus?.hasKey
    && normalizedBaseUrl
    && normalizedModel,
  );
  // 连接测试不再是对话前置：未验证也直接发请求，失败由编排器回落为真实错误的助手消息。
  const interactionBusy = isParsing || isCoaching || pendingActionKey !== null;
  const inputPanelBusy = isParsing || isCoaching;
  const allowWellnessWrites = aiSettings?.allowWellnessWrites ?? true;
  const activeEntryContext = workingEntryContext ?? entryContext;
  const sourcePage = activeEntryContext?.currentPage ?? 'ai-assistant';
  const sourceLabel = activeEntryContext?.sourceLabel;
  const sourceIntent = activeEntryContext?.description;
  const contextSummary = activeEntryContext?.contextSummary;
  const sourceUi = getAIAssistantEntrySourceUi(activeEntryContext?.source ?? 'ai-assistant');
  const activeDraftScopeKey = getLocalAIAssistantDraftScopeKey(activeEntryContext);
  const incomingEntryDraftScopeKey = getLocalAIAssistantDraftScopeKey(entryContext);
  // 包3 G6 跨天翻日：日期锚点改为 state——无入口日期时跟随真实「今天」（定时 +
  // 窗口可见性双触发），带入口日期保持冻结（入口日期是用户选择的查看日，
  // 评测锚点合同「以注入 activeDate 为唯一锚点」不变）。
  const [resolvedActiveDate, setResolvedActiveDate] = useState(
    () => resolveWellnessActiveDate(activeEntryContext?.activeDate, formatDate(new Date())),
  );
  useEffect(() => {
    const entryDate = activeEntryContext?.activeDate;
    if (entryDate) {
      setResolvedActiveDate(resolveWellnessActiveDate(entryDate, formatDate(new Date())));
      return undefined;
    }
    const syncToToday = () => {
      const today = formatDate(new Date());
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
  }, [activeEntryContext?.activeDate]);
  const effectiveActiveDate = resolvedActiveDate;
  const effectiveWeekRange = getWeekRange(createDateFromDateString(effectiveActiveDate));
  const projectProgressWriteSource: NonNullable<ProgressRecord['source']> =
    activeEntryContext?.source === 'task-manager' ? 'manager' : 'daily';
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
  const isDrawerSurface = surfaceMode === 'drawer';
  const showWorkbenchPanels = !isDrawerSurface;
  const showLegacyWorkbenchPanels = false;
  const clarificationQuestions = parseResult?.parsed.clarificationQuestions ?? [];
  const hasStructuredClarificationQuestions = clarificationQuestions.length > 0;
  const hasStructuredClarificationSelection = !isClarificationSelectionEmpty(
    filterClarificationSelections(parseResult, clarificationSelections),
  );
  const canSubmitClarification = hasStructuredClarificationQuestions
    ? hasStructuredClarificationSelection || Boolean(followUpInput.trim())
    : Boolean(followUpInput.trim());

  const updateParseResult = (
    updater: (current: NonNullable<AIAssistantParseResult>) => AIAssistantParseResult,
  ) => {
    setParseResult((current) => {
      if (!current) {
        return current;
      }

      return normalizeParseResult(updater(current), settings);
    });
  };

  const updateParsedPayload = (
    updater: (current: AIAssistantParsePayload) => AIAssistantParsePayload,
    metaUpdater?: (current: CandidateUiMeta) => CandidateUiMeta,
  ) => {
    updateParseResult((current) => ({
      ...current,
      parsed: updater(current.parsed),
    }));

    if (metaUpdater) {
      setCandidateUiMeta((current) => metaUpdater(current));
    }
  };

  const createUiId = (prefix: string): string => `${prefix}:${nextUiIdRef.current++}`;

  const createCandidateUiMeta = (payload: AIAssistantParsePayload): CandidateUiMeta => ({
    taskIds: (payload.tasks ?? []).map(() => createUiId('task')),
    taskUpdateIds: (payload.taskUpdates ?? []).map(() => createUiId('task-update')),
    projectProgressIds: (payload.projectProgressCandidates ?? []).map(() => createUiId('project-progress')),
    focusIds: (payload.focusCandidates ?? []).map(() => createUiId('focus')),
    dietIds: (payload.dietCandidates ?? []).map(() => createUiId('diet')),
    habitRecordIds: (payload.habitRecordCandidates ?? []).map(() => createUiId('habit-record')),
    habitIds: (payload.habitCandidates ?? []).map(() => createUiId('habit')),
    waterIntakeIds: payload.waterCandidate?.intakes.map(() => createUiId('water-intake')) ?? [],
  });

  const sortMemoryCards = (cards: AIMemoryCard[]): AIMemoryCard[] =>
    [...cards].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  const applyAvailableTasks = (tasks: Task[] | undefined | null) => {
    setAvailableTasks(
      (tasks ?? [])
        .filter((task) => !task.deletedAt)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    );
  };

  const applyAvailableHabits = (habits: Habit[] | undefined | null) => {
    setAvailableHabits(
      (habits ?? [])
        .filter(isActiveHabit)
        .sort((left, right) => (
          (right.updatedAt ?? right.createdAt).localeCompare(left.updatedAt ?? left.createdAt)
          || right.title.localeCompare(left.title, 'zh-CN')
        )),
    );
  };

  const activeChatModel = chatModel || normalizedModel || 'gpt-4.1-mini';
  const chatRuntimeSettings: AIModelRuntimeSettings = {
    mode: 'standard',
    model: activeChatModel,
    temperature: 0.7,
    topP: 1,
    streaming: streamingEnabled,
    reasoningEffort: chatReasoningEffort,
    autoCollapseThinking: true,
  };
  const chatTopicKeys = useMemo(
    () => resolveAIChatTopicKeys(activeEntryContext, effectiveActiveDate),
    [activeEntryContext, effectiveActiveDate],
  );
  const chatTopicKey = chatTopicKeys[0] ?? 'source:ai-assistant';
  const fallbackChatSession = useMemo<AIChatSession>(() => createTransientAIChatSession({
    topicKey: chatTopicKey,
    activeDate: effectiveActiveDate,
    runtimeSettings: chatRuntimeSettings,
    toolState: chatToolState,
  }), [chatRuntimeSettings, chatToolState, chatTopicKey, effectiveActiveDate]);
  const chatSession = activeChatSession ?? fallbackChatSession;
  const capabilityBadges = resolveAIToolCapabilityBadges({
    validationResult: validationMatchesCurrentConfig ? lastValidation : null,
  });
  // 模型选择真实化：发现列表来自 provider /models（复用 ai:list-models 链路），
  // 当前模型恒在且置顶；切换只作用于当前会话（handleChatModelChange 落 session）。
  const chatModelOptionsState = useAIChatModelOptions({
    providerPreset: providerPresetId,
    baseUrl: normalizedBaseUrl,
    secretVersion: secretStatus?.secretVersion,
    enabled: Boolean(secretStatus?.hasKey && normalizedBaseUrl),
  });
  const chatModelOptions = useMemo(
    () => mergeAIModelOptions(chatModelOptionsState.models, activeChatModel),
    [activeChatModel, chatModelOptionsState.models],
  );
  // 进行时阶段文案随已开启工具轮换（联网 / 本地知识库各占一个阶段）。
  const chatPendingPhases = useMemo(() => {
    const phases = ['正在理解你的请求…', '正在检索本地记录…'];
    if (chatToolState.knowledgeBase) {
      phases.push('正在检索本地知识库…');
    }
    if (chatToolState.webSearch) {
      phases.push('正在联网检索…');
    }
    phases.push('正在整理结果…');
    return phases;
  }, [chatToolState.knowledgeBase, chatToolState.webSearch]);

  // 澄清状态表（questionId → pending/answered + 答案摘要）：驱动流内澄清卡静态化，
  // dock 是唯一回答入口；answerLabel = 已选选项 label 以「、」连接，否则取自由文本。
  const chatClarificationStatusByQuestionId = useMemo<ChatClarificationStatusByQuestionId>(() => {
    const table: Record<string, { status: 'pending' | 'answered'; answerLabel?: string }> = {};
    for (const state of chatClarifications) {
      if (state.status === 'pending') {
        table[state.question.id] = { status: 'pending' };
        continue;
      }
      if (state.status !== 'answered') {
        continue;
      }
      const optionLabels = (state.selectedOptionIds ?? [])
        .map((optionId) => state.question.options
          .find((option) => option.id === optionId)?.label)
        .filter((label): label is string => Boolean(label));
      table[state.question.id] = {
        status: 'answered',
        answerLabel: optionLabels.length > 0
          ? optionLabels.join('、')
          : (state.freeformAnswer ?? '').trim() || undefined,
      };
    }
    return table;
  }, [chatClarifications]);
  // 输入框上方提问卡数据源：只挂 pending，answered 后由静态卡呈现答案。
  const chatPendingClarifications = useMemo(
    () => chatClarifications.filter((state) => state.status === 'pending'),
    [chatClarifications],
  );

  useEffect(() => {
    if (!chatModel && normalizedModel) {
      setChatModel(normalizedModel);
    }
  }, [chatModel, normalizedModel]);

  // 自动恢复未发送的对话草稿与详情栏状态（仅执行一次；旧解析字段不经此恢复）。
  useEffect(() => {
    if (chatDraftRestoreAppliedRef.current) {
      return;
    }
    const draft = recoverableDraft;
    if (!draft || (!draft.chatComposerText?.trim() && !draft.chatInspectorOpen)) {
      return;
    }
    chatDraftRestoreAppliedRef.current = true;
    chatController.hydrate({
      composerText: draft.chatComposerText?.trim() ? draft.chatComposerText : '',
      inspectorOpen: Boolean(draft.chatInspectorOpen),
      inspectorSelection: draft.chatInspectorSelection ?? null,
    });
    // 仅在挂载时恢复一次。
  }, []);

  const persistChatSessionPatch = async (patch: Partial<AIChatSession>): Promise<AIChatSession> => {
    const nowIso = new Date().toISOString();
    const baseSession = activeChatSession ?? chatSession;
    const nextSession: AIChatSession = {
      ...baseSession,
      topicKey: baseSession.topicKey ?? chatTopicKey,
      activeDate: baseSession.activeDate ?? effectiveActiveDate,
      runtimeSettings: patch.runtimeSettings ?? baseSession.runtimeSettings ?? chatRuntimeSettings,
      toolState: patch.toolState ?? baseSession.toolState ?? chatToolState,
      ...patch,
      updatedAt: nowIso,
      archivedAt: patch.archivedAt ?? baseSession.archivedAt ?? null,
    };

    setActiveChatSession(nextSession);
    await aiChatRepository.saveSession(nextSession);
    return nextSession;
  };

  // 阶段 1（根治 H1）：落库失败的重试载荷；notice 条的重试保存入口消费。
  const chatPersistRetryRef = useRef<{
    userMessage: AIChatMessage;
    assistantMessage: AIChatMessage;
    proposals?: AIActionProposal[];
    executions?: AIActionExecution[];
    clarifications?: AIClarificationState[];
  } | null>(null);
  const [chatPersistWarning, setChatPersistWarning] = useState(false);

  const persistChatTurnResult = async (result: {
    userMessage: AIChatMessage;
    assistantMessage: AIChatMessage;
    proposals?: AIActionProposal[];
    executions?: AIActionExecution[];
    clarifications?: AIClarificationState[];
  }) => {
    // 首条用户消息自动生成会话标题（仅覆盖默认标题，不覆盖用户语义的历史标题）。
    const baseSession = activeChatSession ?? chatSession;
    const autoTitle = shouldDeriveConversationTitle(baseSession)
      ? deriveConversationTitle(result.userMessage.text ?? '')
      : undefined;
    // H1（阶段 1）落库时序合同：executions 最先落盘 → proposals → messages →
    // session。sessionId 不依赖补丁结果（upsert 以 base 会话 id 为键），前置取定；
    // 任何后续段失败都不再丢「已发生写入的可撤销性」。全程分段容错：任一段失败
    // 不中断后续段，失败段汇总冒泡（控制器合同：上屏保留 + 可见警告 + 可重试）。
    const persistFailures: string[] = [];
    const describeError = (error: unknown): string =>
      error instanceof Error && error.message.trim() ? error.message : '未知原因';

    const userMessage = {
      ...result.userMessage,
      sessionId: baseSession.id,
    };
    const assistantMessage = {
      ...result.assistantMessage,
      sessionId: baseSession.id,
    };
    const proposals = replacePendingProposalMessageId(
      (result.proposals ?? []).map((proposal) => ({
        ...proposal,
        sessionId: baseSession.id,
      })),
      assistantMessage.id,
    );
    const executions = result.executions ?? [];

    for (const execution of executions) {
      try {
        await aiChatRepository.saveExecution(execution);
      } catch (error) {
        persistFailures.push(`执行记录「${execution.resultSummary}」保存失败：${describeError(error)}`);
      }
    }
    if (proposals.length > 0) {
      try {
        await aiChatRepository.saveProposals(proposals);
      } catch (error) {
        persistFailures.push(`动作提案保存失败：${describeError(error)}`);
      }
    }
    try {
      await aiChatRepository.appendMessage(userMessage);
      await aiChatRepository.appendMessage(assistantMessage);
    } catch (error) {
      persistFailures.push(`对话消息保存失败：${describeError(error)}`);
    }
    try {
      // P4-S5：候选池恢复快照随回合落库——含本轮新入池候选（controller 的 state
      // 在本函数返回后才更新，这里从回合结果同源重算，快照与内存态一致）。
      const turnCandidateRefs = result.assistantMessage.blocks.flatMap(
        (block) => (block.kind === 'candidate-set'
          ? buildPendingCandidateRefs(block.payload, new Date().toISOString())
          : []),
      );
      const pendingSnapshot = turnCandidateRefs.length > 0
        ? mergePendingCandidateRefs(chatPendingCandidatesRef.current, turnCandidateRefs)
        : chatPendingCandidatesRef.current;
      await persistChatSessionPatch({
        ...(autoTitle ? { title: autoTitle } : {}),
        runtimeSettings: chatRuntimeSettings,
        toolState: chatToolState,
        // 包3 G7：会话上次活跃日期随每回合更新——下一回合据此感知隔天。
        activeDate: effectiveActiveDate,
        lastPendingCandidates: pendingSnapshot,
        ...(result.clarifications && result.clarifications.length > 0
          ? { clarifications: result.clarifications }
          : {}),
      });
    } catch (error) {
      persistFailures.push(`会话状态保存失败：${describeError(error)}`);
    }

    if (persistFailures.length > 0) {
      // 失败分型（控制器合同联动）：落库失败不回滚上屏——正式消息保留显示，
      // 附可见警告块与顶部重试入口；重试载荷留存（各段 upsert 幂等，可重复执行）。
      chatPersistRetryRef.current = {
        userMessage,
        assistantMessage,
        proposals,
        executions,
        ...(result.clarifications && result.clarifications.length > 0
          ? { clarifications: result.clarifications }
          : {}),
      };
      setChatPersistWarning(true);
      return {
        userMessage,
        assistantMessage: {
          ...assistantMessage,
          blocks: [
            ...assistantMessage.blocks,
            {
              kind: 'warning' as const,
              warnings: ['本轮内容已生成，但保存到本地记录时部分失败（已执行动作的撤销凭据已优先保存）。可点击顶部通知条的「重试保存」。'],
            },
          ],
        },
        proposals,
        executions,
        persistFailures,
      };
    }

    chatPersistRetryRef.current = null;
    setChatPersistWarning(false);
    return {
      userMessage,
      assistantMessage,
      proposals,
      executions,
    };
  };

  const retryChatPersist = async () => {
    const bundle = chatPersistRetryRef.current;
    if (!bundle) {
      setChatPersistWarning(false);
      return;
    }
    await persistChatTurnResult(bundle);
  };

  // 澄清状态只在此处集中写入：同步刷新 ref 镜像，再触发渲染与持久化由调用方负责。
  const applyChatClarifications = (nextStates: AIClarificationState[]) => {
    chatClarificationsRef.current = nextStates;
    setChatClarifications(nextStates);
  };

  // 回答澄清时叠加生命周期：命中会话澄清集合的 pending 状态标记 answered 并随会话留存，
  // 回答语义（选项 label/自由文本作为新消息重发）由 onAnswerClarification 保持不变。
  // 返回命中的 state（供回答闭环读取 kind/关联提案/原轮输入），未命中返回 null。
  const markChatClarificationAnswered = async (input: {
    questionId: string;
    optionId?: string;
    text?: string;
  }): Promise<AIClarificationState | null> => {
    const answeredAt = new Date().toISOString();
    let matched: AIClarificationState | null = null;
    const nextStates = chatClarificationsRef.current.map((state) => {
      if (state.question.id !== input.questionId || state.status !== 'pending') {
        return state;
      }
      matched = state;
      return {
        ...state,
        status: 'answered' as const,
        ...(input.optionId ? { selectedOptionIds: [input.optionId] } : {}),
        ...(input.text && input.text.trim() ? { freeformAnswer: input.text.trim() } : {}),
        answeredAt,
      };
    });

    if (!matched) {
      return null;
    }

    applyChatClarifications(nextStates);
    await persistChatSessionPatch({ clarifications: nextStates });
    return matched;
  };

  const handleSendChatMessage = async (text: string, stream?: AIChatTurnStreamHandle) => {
    // 会话切换后所有写入都必须落在当前活跃会话，不能用 scope fallback 会话。
    const activeChatId = chatController.activeSession?.id ?? chatSession.id;
    if (!settings || !secretStatus) {
      return persistChatTurnResult(createFailedChatTurn(
        activeChatId,
        text,
        'AI 助手配置尚未加载完成，请稍候重试。',
      ));
    }

    // 流式#7：快照获取与上下文构建并行——先发起 getDB，再在等待期间构建会话历史。
    const snapshotPromise = getDB();
    // 自由对话兜底用：最近会话文本历史；排除乐观/流式占位消息（当前输入会作为 input 单独发送）。
    // 「清空上下文」（H2，2026-10-28 拍板语义）：被排除的历史不再进入模型上下文，
    // 但消息仍保留显示——过滤只发生在装配点，readMessages 不滤（界面仍渲染）。
    const chatHistory: AIFreeformChatHistoryEntry[] = chatController.messages
      .filter((message) => (
        message.status === 'complete'
        && message.contextExcluded !== true
        && !message.id.startsWith('ai-chat-optimistic:')
        && !message.id.startsWith('ai-chat-streaming:')
        && (message.text ?? '').trim().length > 0
      ))
      .slice(-MAX_CHAT_HISTORY_ENTRIES)
      .map((message) => ({
        role: message.role === 'user' ? 'user' as const : 'assistant' as const,
        content: (message.text ?? '').trim(),
        // 包3 G7 跨天对话：历史带创建日期，提示词据此标注日期支撑隔天指代理解。
        ...(message.createdAt ? { createdAt: message.createdAt } : {}),
      }));
    const snapshot = await snapshotPromise;
    // 外搜确认闭环：会话内已回答过确认澄清时注入会话级授权，联网搜索提及
    // 本地记录不再重复询问（'allow-local-context' 才携带摘要外发）。
    const webSearchConsent = readWebSearchConsent(chatClarificationsRef.current);
    const result = await runAIChatTurn({
      sessionId: activeChatId,
      text,
      entry: activeEntryContext ?? DEFAULT_CHAT_ENTRY_CONTEXT,
      snapshot,
      provider: {
        providerPreset: providerPresetId,
        baseUrl: normalizedBaseUrl,
        model: activeChatModel,
        enableStreaming: streamingEnabled,
      },
      runtimeSettings: chatRuntimeSettings,
      toolState: chatToolState,
      activeDate: effectiveActiveDate,
      weekRange: effectiveWeekRange,
      ...(stream ? { runId: stream.runId, onDelta: stream.onDelta } : {}),
      chatHistory,
      // P4-S3/S4：候选池注入——提示词渲染上一轮未确认候选 + 本地空字段确定性沿用。
      ...(chatController.pendingCandidates.length > 0
        ? { recentCandidates: chatController.pendingCandidates }
        : {}),
      // 包3 G7 跨天对话：会话上次活跃日期（每回合落库更新到会话实体），
      // 与当前锚点不同时提示词渲染「会话隔了几天」块。
      ...((activeChatSession ?? chatSession).activeDate
        ? { sessionLastActiveDate: (activeChatSession ?? chatSession).activeDate }
        : {}),
      ...(webSearchConsent ? { webSearchConsent } : {}),
      ...(reflectionConsent
        ? {
          reflectionOptions: {
            includeJournalExcerpts: reflectionConsent.includeJournalExcerpts,
          },
        }
        : {}),
    });

    // 结构化留存不可断：复盘结论先落信件实体（对账锚点），聊天只是形式。
    if (result.reflectionLetter) {
      try {
        await saveReflectionLetter(result.reflectionLetter);
        await refreshReflectionLetters();
      } catch (error) {
        setWriteFeedback({
          type: 'error',
          text: error instanceof Error && error.message.trim()
            ? `复盘信保存失败：${error.message}`
            : '复盘信保存失败',
        });
      }
    }

    const candidateBlock = result.assistantMessage.blocks.find(
      (block) => block.kind === 'candidate-set',
    );

    if (candidateBlock?.kind === 'candidate-set') {
      setParseResult(normalizeParseResult({
        ok: true,
        providerPreset: providerPresetId,
        providerKind: lastValidation?.providerKind ?? 'openai-compatible',
        normalizedBaseUrl,
        normalizedModel: activeChatModel,
        surface: lastValidation?.surface ?? 'responses',
        readiness: lastValidation?.readiness ?? 'green',
        parsedAt: new Date().toISOString(),
        latencyMs: 0,
        message: 'chat-candidate-set',
        warnings: [],
        parsed: candidateBlock.payload,
        error: null,
      }, settings));
      setCandidateUiMeta(createCandidateUiMeta(candidateBlock.payload));
    }

    setInput('');

    // 本轮澄清状态并入会话集合（去重、保留已 answered），随回合一起落库留存。
    const nextClarifications = mergeChatClarificationStates(
      chatClarificationsRef.current,
      result.clarifications,
    );
    applyChatClarifications(nextClarifications);

    return persistChatTurnResult({
      ...result,
      ...(nextClarifications.length > 0 ? { clarifications: nextClarifications } : {}),
    });
  };

  // 阶段 1（T6）：提案确认执行体——状态守卫 → 幂等查重（先于一切校验）→ 执行落库。
  // 在途互斥由 onConfirmProposal 的 inFlight 守卫承担（并发双击防线）。
  const confirmChatProposal = async (proposalId: string) => {
    const proposal = chatController.proposals.find((item) => item.id === proposalId);
    if (
      !proposal
      || proposal.status === 'executed'
      || proposal.status === 'rejected'
      || proposal.executionMode === 'blocked'
      || proposal.riskLevel === 'blocked'
    ) {
      return;
    }

    // 幂等键：同一提案已存在执行记录时直接返回——重复确认（执行后状态更新失败 /
    // 刷新复活）不得二次写库。内存态先查（常态路径零开销），未命中再查库
    // （覆盖刷新/切会话后内存丢失的窗口）。
    const existingExecution = chatController.executions.find(
      (execution) => execution.proposalId === proposalId,
    ) ?? (await aiChatRepository.readAllExecutions()).find(
      (execution) => execution.proposalId === proposalId,
    );
    if (existingExecution) {
      chatController.hydrate({
        proposals: chatController.proposals.map((item) => (
          item.id === proposalId ? { ...item, status: 'executed' as const } : item)),
        ...(chatController.executions.some((execution) => execution.id === existingExecution.id)
          ? {}
          : { executions: [...chatController.executions, existingExecution] }),
      });
      setWriteFeedback({
        type: 'success',
        text: '该操作此前已执行，未重复写入。',
      });
      return;
    }

    try {
      const result = await executeAIActionProposal({
        proposal,
        activeDate: effectiveActiveDate,
        weekRange: effectiveWeekRange,
        executor: 'user-confirmed',
        nowIso: new Date().toISOString(),
      });
      await aiChatRepository.saveProposals([result.proposal]);
      await aiChatRepository.saveExecution(result.execution);
      if (isReflectionProposalId(proposalId)) {
        const letterId = parseReflectionLetterId(proposalId);
        if (letterId) {
          await applyReflectionProposalConfirmed({ letterId, execution: result.execution });
          await refreshReflectionLetters();
        }
      }
      chatController.hydrate({
        proposals: chatController.proposals.map((item) => (
          item.id === proposalId ? result.proposal : item)),
        executions: [...chatController.executions, result.execution],
      });
      setWriteFeedback({
        type: 'success',
        text: result.execution.resultSummary,
      });
    } catch (error) {
      const failureText = error instanceof Error ? error.message : '动作执行失败';
      await aiChatRepository.updateProposalStatus(proposalId, {
        status: 'failed',
        failureMessage: failureText,
      });
      chatController.hydrate({
        proposals: chatController.proposals.map((item) => (
          item.id === proposalId
            ? { ...item, status: 'failed', failureMessage: failureText }
            : item)),
      });
      setWriteFeedback({ type: 'error', text: failureText });
    }
  };

  // 阶段 1（T6）：同一提案的确认执行在途互斥——状态守卫与执行记录查重都是
  // 「事后」防线，挡不住在途窗口内的第二次点击（并发双击会双重写库）。
  const inFlightConfirmProposalIdsRef = useRef<Set<string>>(new Set());

  const chatController = useAIChatController({
    initialSession: chatSession,
    runtimeSettings: chatRuntimeSettings,
    toolState: chatToolState,
    streamingEnabled,
    onSendMessage: handleSendChatMessage,
    onClearMessages: async () => {
      await aiChatRepository.clearSessionMessages(
        chatController.activeSession?.id ?? chatSession.id,
        new Date().toISOString(),
      );
      setParseResult(null);
      setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    },
    onClearContext: async () => {
      const clearedAt = new Date().toISOString();
      await aiChatRepository.markContextCleared(
        chatController.activeSession?.id ?? chatSession.id,
        clearedAt,
      );
      setActiveChatSession((current) => (
        current
          ? {
              ...current,
              contextClearedAt: clearedAt,
              updatedAt: clearedAt,
            }
          : current
      ));
      setWriteFeedback(null);
    },
    onConfirmProposal: async (proposalId) => {
      // 在途互斥（并发双击防线）：同一提案确认在途时后续点击直接返回。
      if (inFlightConfirmProposalIdsRef.current.has(proposalId)) {
        return;
      }
      inFlightConfirmProposalIdsRef.current.add(proposalId);
      try {
        await confirmChatProposal(proposalId);
      } finally {
        inFlightConfirmProposalIdsRef.current.delete(proposalId);
      }
    },
    onRejectProposal: async (proposalId) => {
      const proposal = chatController.proposals.find((item) => item.id === proposalId);
      if (!proposal || proposal.status === 'executed' || proposal.status === 'rejected') {
        return;
      }

      await aiChatRepository.updateProposalStatus(proposalId, { status: 'rejected' });
      if (isReflectionProposalId(proposalId)) {
        const letterId = parseReflectionLetterId(proposalId);
        if (letterId) {
          await applyReflectionProposalRejected(letterId);
          await refreshReflectionLetters();
        }
      }
      chatController.hydrate({
        proposals: chatController.proposals.map((item) => (
          item.id === proposalId
            ? { ...item, status: 'rejected' }
            : item)),
      });
    },
    onUndoExecution: async (executionId) => {
      const execution = chatController.executions.find((item) => item.id === executionId);
      if (!execution || execution.undoneAt) {
        return;
      }

      try {
        const undone = await undoAIActionExecution(execution);
        await aiChatRepository.saveExecution(undone);
        await aiChatRepository.updateProposalStatus(execution.proposalId, {
          status: 'undone',
        });
        if (isReflectionProposalId(execution.proposalId)) {
          const letterId = parseReflectionLetterId(execution.proposalId);
          if (letterId) {
            await applyReflectionProposalUndone(letterId);
            await refreshReflectionLetters();
          }
        }
        chatController.hydrate({
          proposals: chatController.proposals.map((item) => (
            item.id === execution.proposalId
              ? { ...item, status: 'undone' }
              : item)),
          executions: chatController.executions.map((item) => (
            item.id === executionId ? undone : item)),
        });
        setWriteFeedback({ type: 'success', text: '已撤销该动作' });
      } catch (error) {
        const failureText = error instanceof Error ? error.message : '撤销失败';
        setWriteFeedback({ type: 'error', text: failureText });
      }
    },
    onAnswerClarification: async (input) => {
      // 状态生命周期：命中会话澄清集合的 pending 状态标记 answered 并随会话留存。
      const answeredState = await markChatClarificationAnswered(input);

      // 外搜确认闭环（选项回答）：授权已随 answered 留存，自动重发原查询——
      // 重发的轮次由 readWebSearchConsent 注入会话级授权，编排器直接执行搜索。
      if (
        answeredState?.id === WEB_SEARCH_CONSENT_CLARIFICATION_ID
        && input.optionId
        && answeredState.originTurnText?.trim()
      ) {
        await chatController.sendMessage(answeredState.originTurnText.trim());
        return;
      }

      // risk-confirm 闭环：「取消操作」直接拒绝关联提案（不发消息）；「解释风险」
      // 带上提案标题与摘要发送，让模型有据可解释（该分支提案无流内动作卡）。
      if (answeredState?.kind === 'risk-confirm' && input.optionId) {
        if (input.optionId === 'reject') {
          for (const proposalId of answeredState.relatedProposalIds) {
            await chatController.rejectProposal(proposalId);
          }
          setWriteFeedback({ type: 'success', text: '已取消该操作' });
          return;
        }
        if (input.optionId === 'explain') {
          const relatedProposals = chatController.proposals.filter((proposal) =>
            answeredState.relatedProposalIds.includes(proposal.id));
          const explainText = relatedProposals.length > 0
            ? `请解释这个操作的风险：${relatedProposals
              .map((proposal) => `「${proposal.title}」（${proposal.summary}）`)
              .join('；')}`
            : '请解释刚才那个操作的风险。';
          await chatController.sendMessage(explainText);
          return;
        }
      }

      // 对话式澄清：选项/补充作为新的对话消息发送，走既有 runAIChatTurn 重新解析。
      if (input.text && input.text.trim()) {
        await chatController.sendMessage(input.text.trim());
        return;
      }
      if (input.optionId) {
        // 选项 label 优先取自澄清 state 自身的 options（消息可能已被清空，
        // 且跨消息同 optionId 时翻消息流可能找错）。
        const optionLabel = answeredState?.question.options
          .find((option) => option.id === input.optionId)?.label;
        await chatController.sendMessage(optionLabel ?? input.optionId);
      }
    },
  });

  // P4-S5：候选池 state → ref 镜像（回合落库链读取）。
  useEffect(() => {
    chatPendingCandidatesRef.current = chatController.pendingCandidates;
  }, [chatController.pendingCandidates]);

  // P4-S5：确认成功后从池中移除同实体候选（任务建/任务改共用）。
  const removePoolCandidatesByEntity = (kind: 'tasks' | 'taskUpdates', entityTitle: string) => {
    const name = entityTitle.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!name) {
      return;
    }
    chatController.removePendingCandidates((ref) => {
      if (ref.kind !== kind) {
        return false;
      }
      const payload = ref.payload as Record<string, unknown> | null;
      const target = kind === 'tasks'
        ? payload?.title
        : (payload?.targetHint ?? payload?.targetTitle ?? payload?.taskTitle ?? payload?.title);
      return typeof target === 'string'
        && target.trim().replace(/\s+/g, ' ').toLowerCase() === name;
    });
  };

  // 发起一次复盘对话：已确认过外发范围则直接发送，否则打开一次性确认弹层。
  const startWeeklyReflectionConversation = React.useCallback(async () => {
    if (reflectionBusy) {
      return;
    }

    if (reflectionConsent?.confirmed) {
      chatController.sendMessage(WEEKLY_REFLECTION_COMMAND_TEXT);
      return;
    }

    setReflectionBusy(true);
    try {
      const snapshot = await getDB();
      const window = resolveReflectionWindow(effectiveActiveDate);
      const pack = buildWeeklyReflectionPack(snapshot, {
        weekStart: window.weekStart,
        weekEnd: window.weekEnd,
      });
      setReflectionConsentPack(pack);
      setReflectionConsentOpen(true);
    } finally {
      setReflectionBusy(false);
    }
  }, [chatController, effectiveActiveDate, reflectionBusy, reflectionConsent?.confirmed]);

  const handleReflectionConsentConfirm = (includeJournalExcerpts: boolean) => {
    setReflectionConsent({ confirmed: true, includeJournalExcerpts });
    setReflectionConsentOpen(false);
    chatController.sendMessage(WEEKLY_REFLECTION_COMMAND_TEXT);
  };

  useEffect(() => {
    let cancelled = false;

    const hydrateChatState = async () => {
      try {
        const sessions = await aiChatRepository.readActiveSessions();
        // 上次使用的会话指针优先（按 scope 记忆）；未命中再走「scope 内最近更新」回退。
        const pointerSessionId = readAIChatActiveSessionId(chatTopicKey);
        const pointerSession = pointerSessionId
          ? sessions.find((session) => session.id === pointerSessionId && !session.archivedAt)
          : null;
        const selectedSession = pointerSession
          ?? selectActiveChatSession(sessions, chatTopicKeys)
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
        setChatModel(nextRuntimeSettings.model);
        setChatReasoningEffort(nextRuntimeSettings.reasoningEffort ?? 'default');
        setChatToolState(nextToolState);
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
  }, [chatController.chatBusy, chatTopicKey, effectiveActiveDate]);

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
      setChatModel(nextRuntimeSettings.model);
      setChatReasoningEffort(nextRuntimeSettings.reasoningEffort ?? 'default');
      setChatToolState(normalizeChatToolState(session.toolState));
      chatController.hydrate({
        session,
        messages,
        proposals,
        executions,
        inspectorSelection: null,
      });
      setParseResult(null);
      setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
      writeAIChatActiveSessionId(chatTopicKey, session.id);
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
    setActiveChatSession(nextSession);
    applyChatClarifications([]);
    chatController.hydrate({
      session: nextSession,
      messages: [],
      proposals: [],
      executions: [],
      inspectorSelection: null,
    });
    setParseResult(null);
    setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    // 瞬态会话未持久化也能先记指针；首条消息落库后指针自然命中。
    writeAIChatActiveSessionId(chatTopicKey, nextSession.id);
  };

  // 流式#1/#2 渲染收敛：传给 ComposerBar / ChatMessageList / InspectorPanel 的回调
  // 全部 useCallback 化（controller 命令方法引用经 latest-ref 保持稳定），
  // 流式 flush 与无关状态变化引发的整页重渲染不再击穿子组件 memo。
  const handleChatComposerChange = useCallback((value: string) => {
    chatController.setComposerText(value);
    setInput(value);
  }, [chatController.setComposerText]);

  const handleChatModelChange = useCallback((model: string) => {
    setChatModel(model);
    void persistChatSessionPatch({
      runtimeSettings: {
        ...chatRuntimeSettings,
        model,
      },
      toolState: chatToolState,
    });
  }, [chatRuntimeSettings, chatToolState]);

  const handleChatReasoningEffortChange = useCallback((effort: AIModelReasoningEffort) => {
    setChatReasoningEffort(effort);
    void persistChatSessionPatch({
      runtimeSettings: {
        ...chatRuntimeSettings,
        reasoningEffort: effort,
      },
      toolState: chatToolState,
    });
  }, [chatRuntimeSettings, chatToolState]);

  const handleChatToolStateChange = useCallback((toolState: AIAssistantDefaultToolState) => {
    setChatToolState(toolState);
    void persistChatSessionPatch({
      runtimeSettings: chatRuntimeSettings,
      toolState,
    });
  }, [chatRuntimeSettings]);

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
  }, [chatController.setComposerText, startWeeklyReflectionConversation]);

  /** 引用用户消息回填输入框并聚焦（不自动发送，保留编辑余地）。 */
  const handleEditUserMessage = useCallback((text: string) => {
    chatController.setComposerText(text);
    setInput(text);
    setComposerFocusSignal((current) => current + 1);
  }, [chatController.setComposerText]);

  /** 失败重试：把上一条用户消息原样重发（流式#1 回调稳定化）。 */
  const handleRetryChatMessage = useCallback((text: string) => {
    void chatController.sendMessage(text);
  }, [chatController.sendMessage]);

  /** 发送即清空旧解析输入镜像，与 composer 乐观清空保持一致。 */
  const handleSendComposerMessage = useCallback((text: string) => {
    setInput('');
    void chatController.sendMessage(text);
  }, [chatController.sendMessage]);

  /** 右栏页签切换（侧边栏#6）：openInspector 合并语义保留既有定位字段。 */
  const handleInspectorTabSelect = useCallback((tab: AIInspectorSelection['tab']) => {
    chatController.openInspector({ tab });
  }, [chatController.openInspector]);

  /**
   * 候选组批量确认（侧边栏#4）：通知型入口——读右栏当前编辑值
   * （parseResult.parsed 的任务候选）执行确认，不再信任消息块内快照 payload；
   * 确认后同步消息流 candidate-set 块的 payload，避免残留已写入候选。
   */
  // 写入互斥闸门（候选确认/撤销共用）：useCallback 化，供批量确认回调稳定依赖。
  const beginConfirmAction = useCallback((actionKey: string): boolean => {
    if (parseInFlightRef.current || pendingActionKey !== null) {
      return false;
    }

    queueMicrotask(() => {
      setPendingActionKey((current) => current ?? actionKey);
    });
    setWriteFeedback(null);
    return true;
  }, [pendingActionKey]);

  const finishConfirmAction = useCallback(() => {
    setPendingActionKey(null);
  }, []);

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
    const nextMessages = chatController.messages.map((message) => {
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
    chatController.hydrate({ messages: nextMessages });
    await Promise.all(changedMessages.map((changed) => (
      aiChatRepository.patchMessage(changed.id, { blocks: changed.blocks })
    )));
  }, [chatController.hydrate, chatController.messages, settings]);

  /**
   * 阶段 2（H5 审计化）：任务候选确认改走「候选 → 合成提案 → 风险裁决（执行前
   * 复验）→ 执行 → 执行记录」完整链路——与动作提案确认同一条写库规则；提案与
   * 执行记录持久化后，候选确认同样有审计凭据、可撤销。幂等仍由候选指纹承担。
   */
  const buildTaskCandidateAuditProposal = (
    candidate: AIAssistantTaskCandidate,
  ): AIActionProposal => ({
    id: `candidate-task:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    sessionId: chatController.activeSession?.id ?? chatSession.id,
    messageId: 'assistant-message-pending',
    toolName: 'task.create',
    title: '新建任务（候选确认）',
    summary: `确认候选「${candidate.title}」并写入任务管理`,
    arguments: {
      title: candidate.title,
      ...(candidate.description?.trim() ? { description: candidate.description } : {}),
      ...(candidate.planDate?.trim() ? { planDate: candidate.planDate } : {}),
      ...(typeof candidate.estimatedMinutes === 'number'
        ? { estimatedTime: candidate.estimatedMinutes }
        : {}),
      ...(candidate.startTime?.trim() ? { startTime: candidate.startTime } : {}),
      ...(candidate.endTime?.trim() ? { endTime: candidate.endTime } : {}),
      ...(candidate.quadrant ? { quadrant: candidate.quadrant } : {}),
      ...(candidate.scene ? { scene: candidate.scene } : {}),
      ...(candidate.color?.trim() ? { color: candidate.color } : {}),
      ...(candidate.status ? { status: candidate.status } : {}),
      isDailyPlan: candidate.isDailyPlan === true,
      // 2026-11-10 G3 立项①：周期候选经本地词法换算后随提案透传（task.create 合同已支持）。
      ...(candidate.recurring
        ? {
          dateMode: 'recurring' as const,
          recurringRule: {
            frequency: candidate.recurring.frequency,
            interval: candidate.recurring.interval,
            ...(candidate.recurring.byDay?.length ? { byDay: candidate.recurring.byDay } : {}),
          },
        }
        : {}),
      ...(candidate.recurringPhrase ? { recurringPhrase: candidate.recurringPhrase } : {}),
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [],
    createdAt: new Date().toISOString(),
    status: 'pending',
  });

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
        const proposal = buildTaskCandidateAuditProposal(candidate);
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
        auditProposals.push(result.proposal);
        auditExecutions.push(result.execution);
        confirmedCount += 1;
      }
      if (confirmedCount > 0) {
        // 审计凭据持久化（提案 + 执行记录）：失败不回滚已发生的写入，
        // 以可见反馈暴露（与回合落库失败分型同语义）。
        try {
          await aiChatRepository.saveProposals(auditProposals);
          for (const execution of auditExecutions) {
            await aiChatRepository.saveExecution(execution);
          }
          chatController.hydrate({
            executions: [...chatController.executions, ...auditExecutions],
          });
        } catch (auditError) {
          setWriteFeedback({
            type: 'error',
            text: `任务已写入，但审计记录保存失败：${auditError instanceof Error && auditError.message.trim() ? auditError.message : '未知原因'}`,
          });
        }
        applyAvailableTasks(await taskRepository.readAll());
        updateParsedPayload((current) => ({
          ...current,
          tasks: current.tasks.filter(
            (candidate) => !confirmedTaskFingerprintsRef.current.has(
              createTaskCandidateFingerprint(candidate),
            ),
          ),
        }), (current) => ({
          ...current,
          taskIds: current.taskIds.filter(
            (taskId) => !confirmedTaskFingerprintsRef.current.has(taskId),
          ),
        }));
        // 同步消息流内的 candidate-set 块 payload（移除已确认候选，含持久化补丁——
        // H5：恢复路径不再复活已确认候选）。
        await syncCandidateSetBlocksAfterConfirm();
        showWriteSuccess(`${confirmedCount} 条任务候选已写入任务管理`);
      }
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: error instanceof Error && error.message.trim()
          ? error.message
          : '批量确认写入失败',
      });
    } finally {
      finishConfirmAction();
    }
  }, [
    beginConfirmAction,
    chatController.executions,
    chatController.hydrate,
    chatController.messages,
    effectiveActiveDate,
    effectiveWeekRange,
    finishConfirmAction,
    parseResult,
    showWriteSuccess,
    syncCandidateSetBlocksAfterConfirm,
    updateParsedPayload,
  ]);

  /** 候选组批量忽略：纯 UI 状态操作，按指纹移除任务候选，不动任何已写入数据。 */
  const handleIgnoreAllCandidates = useCallback((payload: AIAssistantParsePayload) => {
    if (!parseResult || payload.tasks.length === 0) {
      return;
    }
    const ignoredFingerprints = new Set(
      payload.tasks.map((candidate) => createTaskCandidateFingerprint(candidate)),
    );
    updateParsedPayload((current) => ({
      ...current,
      tasks: current.tasks.filter(
        (candidate) => !ignoredFingerprints.has(createTaskCandidateFingerprint(candidate)),
      ),
    }), (current) => ({
      ...current,
      taskIds: current.taskIds.filter((taskId) => !ignoredFingerprints.has(taskId)),
    }));
  }, [parseResult, updateParsedPayload]);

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

  const createWorkingDraftSnapshot = (): WorkingDraftSnapshot => ({
    input,
    followUpInput,
    clarificationThread,
    clarificationSelections: filterClarificationSelections(parseResult, clarificationSelections),
    parseResult,
    recallQuery,
    recallResult,
    coachInput,
    coachResult,
    chatComposerText: chatController.composerText,
    chatInspectorOpen: chatController.inspectorOpen,
    chatInspectorSelection: chatController.inspectorSelection,
  });

  const createLocalDraftSnapshot = (): AIAssistantLocalDraftSnapshot => ({
    savedAt: new Date().toISOString(),
    ...createWorkingDraftSnapshot(),
  });

  useEffect(() => {
    setRecoverableDraft(readMeaningfulRecoverableDraft(activeEntryContext));
  }, [activeDraftScopeKey, activeEntryContext]);

  useEffect(() => {
    const snapshot = createLocalDraftSnapshot();
    const snapshotScopeKey = draftScopeKeyRef.current;

    if (!hasMeaningfulWorkingDraftContent(snapshot, activeEntryContext)) {
      return;
    }

    writeLocalAIAssistantDraft(snapshot, snapshotScopeKey);
    setRecoverableDraft(snapshot);
  }, [
    coachInput,
    coachResult,
    chatController.composerText,
    chatController.inspectorOpen,
    chatController.inspectorSelection,
    clarificationSelections,
    clarificationThread,
    followUpInput,
    input,
    parseResult,
    recallQuery,
    recallResult,
    activeEntryContext,
  ]);

  useEffect(() => {
    if (!entryContext) {
      if (hasMeaningfulWorkingDraftContent({
        input,
        followUpInput,
        clarificationThread,
        clarificationSelections,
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
      followUpInput,
      clarificationThread,
      clarificationSelections,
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
    chatController.setComposerText('');
    setRecallQuery('');
    setCoachInput('');
    setParseResult(null);
    setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    setClarificationThread(EMPTY_CLARIFICATION_THREAD);
    setClarificationSelections({});
    setFollowUpInput('');
    setRecallResult(null);
    setRecallError(null);
    setCoachResult(null);
    setCoachError(null);
    setWriteFeedback(null);

    if (entryContext.initialIntent === 'recall') {
      setRecallQuery(nextSuggestedInput);
      chatController.setComposerText(nextSuggestedInput);
      return;
    }

    if (entryContext.initialIntent === 'coach') {
      setCoachInput(nextSuggestedInput);
      chatController.setComposerText(nextSuggestedInput);
      return;
    }

    if (entryContext.initialIntent === 'weekly-reflection') {
      chatController.setComposerText(WEEKLY_REFLECTION_COMMAND_TEXT);
      void startWeeklyReflectionConversation();
      return;
    }

    setInput(nextSuggestedInput);
    chatController.setComposerText(nextSuggestedInput);
  }, [
    clarificationThread,
    clarificationSelections,
    coachInput,
    coachResult,
    entryContext,
    followUpInput,
    incomingEntryDraftScopeKey,
    input,
    startWeeklyReflectionConversation,
    parseResult,
    recallQuery,
    recallResult,
    workingEntryContext,
    activeEntryContext,
    chatController.setComposerText,
  ]);

  const handleUndoLatestAutoAction = async () => {
    if (!latestUndoableAction) {
      return;
    }

    if (!beginConfirmAction(`undo:auto:${latestUndoableAction.id}`)) {
      return;
    }

    try {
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

  const handleRestoreDraft = () => {
    if (!recoverableDraft || interactionBusy) {
      return;
    }

    confirmedTaskFingerprintsRef.current.clear();
    const normalizedParseResult = recoverableDraft.parseResult
      ? normalizeParseResult(recoverableDraft.parseResult, settings)
      : null;
    const restoredChatComposerText = recoverableDraft.chatComposerText?.trim()
      ? recoverableDraft.chatComposerText
      : recoverableDraft.input;

    draftScopeKeyRef.current = activeDraftScopeKey;
    setInput(recoverableDraft.input);
    chatController.hydrate({
      composerText: restoredChatComposerText,
      inspectorOpen: recoverableDraft.chatInspectorOpen,
      inspectorSelection: recoverableDraft.chatInspectorSelection ?? null,
    });
    setParseResult(normalizedParseResult);
    setClarificationThread(recoverableDraft.clarificationThread);
    setClarificationSelections(
      filterClarificationSelections(
        normalizedParseResult,
        recoverableDraft.clarificationSelections,
      ),
    );
    setFollowUpInput(recoverableDraft.followUpInput);
    setRecallQuery(recoverableDraft.recallQuery ?? '');
    setRecallResult(recoverableDraft.recallResult ?? null);
    setRecallError(null);
    setCoachInput(recoverableDraft.coachInput ?? '');
    setCoachResult(recoverableDraft.coachResult ?? null);
    setCoachError(null);
    setCandidateUiMeta(
      normalizedParseResult
        ? createCandidateUiMeta(normalizedParseResult.parsed)
        : EMPTY_CANDIDATE_UI_META,
    );
    setWriteFeedback(null);
  };

  const handleClearParseWorkspace = () => {
    if (interactionBusy) {
      return;
    }

    const currentDraftSnapshot = createLocalDraftSnapshot();
    if (hasMeaningfulWorkingDraftContent(currentDraftSnapshot, activeEntryContext)) {
      writeLocalAIAssistantDraft(currentDraftSnapshot, activeDraftScopeKey);
      setRecoverableDraft(currentDraftSnapshot);
    }

    confirmedTaskFingerprintsRef.current.clear();
    lastParseAttemptRef.current = null;
    setInput('');
    chatController.setComposerText('');
    setParseResult(null);
    setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    setClarificationThread(EMPTY_CLARIFICATION_THREAD);
    setClarificationSelections({});
    setFollowUpInput('');
    setWriteFeedback(null);
  };

  const handleRetryParse = async () => {
    const lastParseAttempt = lastParseAttemptRef.current;
    if (!lastParseAttempt) {
      return;
    }

    await runParse(lastParseAttempt.input, lastParseAttempt.clarificationThread);
  };

  const runParse = async (
    submittedInput: string,
    nextClarificationThread: ClarificationThreadState,
  ) => {
    if (parseInFlightRef.current || pendingActionKey !== null) {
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
      clarificationThread: nextClarificationThread,
    };

    parseInFlightRef.current = true;
    setIsParsing(true);
    setWriteFeedback(null);
    setClarificationThread(nextClarificationThread);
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
          source: activeEntryContext?.source ?? 'ai-assistant',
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
        setClarificationSelections({});
        setCandidateUiMeta(createCandidateUiMeta(nextParsedPayload));
        setFollowUpInput('');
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
        setClarificationSelections({});
        setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
      });
    } finally {
      parseInFlightRef.current = false;
      setIsParsing(false);
    }
  };

  const handleParse = async () => {
    const trimmedInput = input.trim();
    confirmedTaskFingerprintsRef.current.clear();
    await runParse(trimmedInput, {
      baseInput: trimmedInput,
      followUps: [],
    });
  };

  const handleClarificationParse = async () => {
    const currentParseResult = parseResult;
    if (!clarificationThread.baseInput || !currentParseResult) {
      return;
    }

    const nextFollowUp = hasStructuredClarificationQuestions
      ? buildStructuredClarificationFollowUp(
        currentParseResult,
        clarificationSelections,
        followUpInput,
      )
      : followUpInput.trim();
    if (!nextFollowUp.trim()) {
      return;
    }

    const nextFollowUps = [...clarificationThread.followUps, nextFollowUp];

    await runParse(
      buildClarificationParseInput(clarificationThread.baseInput, nextFollowUps),
      {
        baseInput: clarificationThread.baseInput,
        followUps: nextFollowUps,
      },
    );
  };

  const handleClarificationSelectionChange = (
    questionId: string,
    selectedOptionIds: string[],
  ) => {
    const question = clarificationQuestions.find((item) => item.id === questionId);
    if (!question) {
      return;
    }

    const validOptionIds = new Set(question.options.map((option) => option.id));
    const normalizedSelectedOptionIds = selectedOptionIds
      .map((optionId) => optionId.trim())
      .filter(Boolean)
      .filter((optionId, index, array) => array.indexOf(optionId) === index)
      .filter((optionId) => validOptionIds.has(optionId));
    const nextSelectedOptionIds = question.selectionMode === 'single'
      ? normalizedSelectedOptionIds.slice(0, 1)
      : normalizedSelectedOptionIds;

    setClarificationSelections((current) => {
      const next = { ...current };
      if (nextSelectedOptionIds.length === 0) {
        delete next[questionId];
      } else {
        next[questionId] = nextSelectedOptionIds;
      }

      return filterClarificationSelections(parseResult, next);
    });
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
      const proposal = buildTaskCandidateAuditProposal(candidate);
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
      chatController.hydrate({
        executions: [...chatController.executions, result.execution],
      });
      // 审计凭据持久化：失败不回滚已发生的写入，以可见反馈暴露。
      try {
        await aiChatRepository.saveProposals([result.proposal]);
        await aiChatRepository.saveExecution(result.execution);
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
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '任务写入失败',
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
        showInLibrary: draft.showInLibrary,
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
    const targetIsLastWeek = normalizedDraft.weekTarget === 'previous';
    const targetWeekRange = shiftWeekRange(effectiveWeekRange, targetIsLastWeek ? -1 : 0);
    try {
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
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '保存记忆草稿失败',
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
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '确认记忆草稿失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleDismissMemoryDraft = (index: number) => {
    if (interactionBusy) {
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
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '更新记忆状态失败',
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
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '归档记忆失败',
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
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '删除记忆失败',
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
        text:
          error instanceof Error && error.message.trim()
            ? error.message
            : '更新记忆失败',
      });
    } finally {
      finishConfirmAction();
    }
  };

  const handleRecallSearch = async () => {
    const normalizedQuery = recallQuery.trim();
    if (!normalizedQuery || isRecalling || interactionBusy) {
      return;
    }

    setIsRecalling(true);
    setRecallError(null);

    try {
      const snapshot = await getDB();
      const result = searchAIAssistantContextPack(
        buildAIAssistantContextPack(snapshot, {
          source: activeEntryContext?.source ?? 'ai-assistant',
          activeDate: effectiveActiveDate,
          memories: memoryCards,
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

        touchedCards.forEach((card) => maybeUpsertMemoryCard(card));
      }
    } catch (error) {
      setRecallError(
        error instanceof Error && error.message.trim()
          ? error.message
          : '本地回看失败',
      );
    } finally {
      setIsRecalling(false);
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
      const contextPack = buildAIAssistantContextPack(snapshot, {
        source: activeEntryContext?.source ?? 'ai-assistant',
        activeDate: effectiveActiveDate,
        memories: memoryCards,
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
      setCoachError(
        error instanceof Error && error.message.trim()
          ? error.message
          : '学业陪跑请求失败',
      );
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

  const handleDismissTask = (index: number) => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      tasks: current.tasks.filter((_, taskIndex) => taskIndex !== index),
    }), (current) => ({
      ...current,
      taskIds: current.taskIds.filter((_, taskIndex) => taskIndex !== index),
    }));
  };

  const handleDismissTaskUpdate = (index: number) => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      taskUpdates: (current.taskUpdates ?? []).filter((_, candidateIndex) => candidateIndex !== index),
    }), (current) => ({
      ...current,
      taskUpdateIds: current.taskUpdateIds.filter((_, candidateIndex) => candidateIndex !== index),
    }));
  };

  const handleDismissDailySummary = () => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      dailySummaryDraft: null,
    }));
  };

  const handleDismissWeeklyReview = () => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      weeklyReviewDraft: null,
    }));
  };

  const handleDismissSleep = () => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
        sleepCandidate: null,
      }));
  };

  const handleDismissFocus = (index: number) => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      focusCandidates: current.focusCandidates.filter((_, itemIndex) => itemIndex !== index),
    }), (current) => ({
      ...current,
      focusIds: current.focusIds.filter((_, itemIndex) => itemIndex !== index),
    }));
  };

  const handleDismissDiet = (index: number) => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      dietCandidates: current.dietCandidates.filter((_, itemIndex) => itemIndex !== index),
    }), (current) => ({
      ...current,
      dietIds: current.dietIds.filter((_, itemIndex) => itemIndex !== index),
    }));
  };

  const handleDismissWater = () => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      waterCandidate: null,
    }));
  };

  const handleDismissHabitRecord = (index: number) => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      habitRecordCandidates: current.habitRecordCandidates.filter((_, itemIndex) => itemIndex !== index),
    }), (current) => ({
      ...current,
      habitRecordIds: current.habitRecordIds.filter((_, itemIndex) => itemIndex !== index),
    }));
  };

  const handleDismissHabit = (index: number) => {
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      habitCandidates: current.habitCandidates.filter((_, itemIndex) => itemIndex !== index),
    }), (current) => ({
      ...current,
      habitIds: current.habitIds.filter((_, itemIndex) => itemIndex !== index),
    }));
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
    if (interactionBusy) {
      return;
    }

    updateParsedPayload((current) => ({
      ...current,
      projectProgressCandidates: (current.projectProgressCandidates ?? []).filter(
        (_, candidateIndex) => candidateIndex !== index,
      ),
    }), (current) => ({
      ...current,
      projectProgressIds: current.projectProgressIds.filter((_, candidateIndex) => candidateIndex !== index),
    }));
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
  };

  const candidateInspectorContent = parseResult ? (
  <CandidateCards
    result={parseResult}
    entrySource={activeEntryContext?.source}
    availableTasks={availableTasks}
    availableHabits={availableHabits}
    activeDate={effectiveActiveDate}
    taskIds={candidateUiMeta.taskIds}
    taskUpdateIds={candidateUiMeta.taskUpdateIds}
    projectProgressIds={candidateUiMeta.projectProgressIds}
    focusIds={candidateUiMeta.focusIds}
    dietIds={candidateUiMeta.dietIds}
    habitRecordIds={candidateUiMeta.habitRecordIds}
    habitIds={candidateUiMeta.habitIds}
    waterIntakeIds={candidateUiMeta.waterIntakeIds}
    busy={interactionBusy}
    parsing={isParsing}
    wellnessWriteEnabled={allowWellnessWrites}
    pendingActionKey={pendingActionKey}
    clarificationSelections={clarificationSelections}
    followUpValue={followUpInput}
    followUpSubmitDisabled={!canSubmitClarification}
    onFollowUpChange={setFollowUpInput}
    onFollowUpSubmit={handleClarificationParse}
    onRetryParse={handleRetryParse}
    onClarificationSelectionChange={handleClarificationSelectionChange}
    onConfirmTask={handleConfirmTask}
    onTaskChange={handleTaskChange}
    onDismissTask={handleDismissTask}
    onConfirmTaskUpdate={handleConfirmTaskUpdate}
    onTaskUpdateChange={handleTaskUpdateChange}
    onDismissTaskUpdate={handleDismissTaskUpdate}
    onConfirmProjectProgress={handleConfirmProjectProgress}
    onProjectProgressChange={handleProjectProgressChange}
    onDismissProjectProgress={handleDismissProjectProgress}
    onConfirmDailySummary={handleConfirmDailySummary}
    onDailySummaryChange={handleDailySummaryChange}
    onDismissDailySummary={handleDismissDailySummary}
    onConfirmWeeklyReview={handleConfirmWeeklyReview}
    onWeeklyReviewChange={handleWeeklyReviewChange}
    onDismissWeeklyReview={handleDismissWeeklyReview}
    onSaveMemoryDraftAsPending={handleSaveMemoryDraftAsPending}
    onConfirmMemoryDraft={handleConfirmMemoryDraft}
    onDismissMemoryDraft={handleDismissMemoryDraft}
    onConfirmFocus={handleConfirmFocus}
    onFocusChange={handleFocusChange}
    onDismissFocus={handleDismissFocus}
    onConfirmSleep={handleConfirmSleep}
    onSleepChange={handleSleepChange}
    onDismissSleep={handleDismissSleep}
    onConfirmDiet={handleConfirmDiet}
    onDietChange={handleDietChange}
    onDismissDiet={handleDismissDiet}
    onConfirmHabitRecord={handleConfirmHabitRecord}
    onHabitRecordChange={handleHabitRecordChange}
    onDismissHabitRecord={handleDismissHabitRecord}
    onConfirmHabit={handleConfirmHabit}
    onHabitChange={handleHabitChange}
    onHabitInitialRecordChange={handleHabitInitialRecordChange}
    onDismissHabit={handleDismissHabit}
    onConfirmWater={handleConfirmWater}
    onWaterChange={handleWaterChange}
    onWaterIntakeChange={handleWaterIntakeChange}
    onAddWaterIntake={handleAddWaterIntake}
    onRemoveWaterIntake={handleRemoveWaterIntake}
    onDismissWater={handleDismissWater}
  />
  ) : (
    <p className="ai-inspector-empty">暂无待确认候选，先在对话里描述要整理的内容。</p>
  );

  // 侧边栏#3：历史页签三来源合并（会话内存 + 本轮执行 + 持久化记录），按时间倒序去重。
  // 侧边栏#1：fromExecution 透传 undoneAt/undoAvailable（撤销徽章数据半边），
  // kind 按 execution.commandName 映射（集中规则表，缺省 task-status-update）。
  interface MergedChatExecutionHistoryItem extends AIAssistantAutoActionExecutionHistoryItem {
    undoneAt?: string;
    undoAvailable?: boolean;
  }
  const mergedExecutionHistoryItems = useMemo((): MergedChatExecutionHistoryItem[] => {
    const merged = new Map<string, MergedChatExecutionHistoryItem>();
    autoActionHistory.forEach((item) => {
      merged.set(item.id, item);
    });
    const fromExecution = (execution: AIActionExecution): MergedChatExecutionHistoryItem => ({
      id: execution.id,
      kind: resolveExecutionHistoryKind(execution.commandName),
      label: execution.failureMessage?.trim()
        ? `${execution.resultSummary}（失败：${execution.failureMessage}）`
        : execution.resultSummary,
      executedAt: execution.executedAt,
      mode: execution.executor === 'auto' ? 'auto-execute' : 'confirm-required',
      source: 'chat',
      ...(execution.undoneAt ? { undoneAt: execution.undoneAt } : {}),
      ...(execution.undoAvailable ? { undoAvailable: true } : {}),
    });
    chatController.executions.forEach((execution) => {
      if (!merged.has(execution.id)) {
        merged.set(execution.id, fromExecution(execution));
      }
    });
    persistedChatExecutions.forEach((execution) => {
      if (!merged.has(execution.id)) {
        merged.set(execution.id, fromExecution(execution));
      }
    });
    return [...merged.values()].sort((left, right) => right.executedAt.localeCompare(left.executedAt));
  }, [autoActionHistory, chatController.executions, persistedChatExecutions]);
  const historyInspectorContent = useMemo(() => (mergedExecutionHistoryItems.length > 0 ? (
          <Card title="执行记录" size="small">
  <Space orientation="vertical" size={10} style={{ width: '100%' }}>
    {mergedExecutionHistoryItems.map((item) => (
      <Space key={item.id} wrap style={{ justifyContent: 'space-between', width: '100%' }}>
        <Text>
          {item.source === 'chat' ? '【对话】' : '【解析】'}
          {item.label}
        </Text>
        <Space size={6}>
          {item.undoneAt ? (
            <Tag data-testid={`ai-inspector-history-undone-${item.id}`}>已撤销</Tag>
          ) : null}
          <Text type="secondary">{formatDateTimeLabel(item.executedAt)}</Text>
        </Space>
      </Space>
    ))}
  </Space>
          </Card>
  ) : (
    <p className="ai-inspector-empty">暂无执行记录</p>
  )), [mergedExecutionHistoryItems]);

  // 侧边栏#2 数据侧：从消息流聚合 citations 块（查看内容 chip / 联网搜索来源），
  // 传给 InspectorPanel 的依据页签做 citationId 通用证据定位。
  // 流式#2 引用稳定：候选/引用/工具调用集合按元素身份浅比较缓存，
  // 流式 flush 只改流式行 blocks，三组集合引用保持不变 → InspectorPanel memo 命中。
  const inspectorCitationsRef = useRef<AIAssistantCitation[] | null>(null);
  const inspectorCitations = useMemo(() => {
    const next = chatController.messages.flatMap((message) =>
      message.blocks.flatMap((block) => (block.kind === 'citations' ? block.citations : [])));
    const previous = inspectorCitationsRef.current;
    if (
      previous
      && previous.length === next.length
      && previous.every((citation, index) => citation === next[index])
    ) {
      return previous;
    }
    inspectorCitationsRef.current = next;
    return next;
  }, [chatController.messages]);

  // 候选快照索引（侧边栏#2 / 流式#2）：仅收集 candidate-set 块（blockId → payload），
  // selection.blockId 命中时候选页签渲染该消息轮次的只读候选快照。
  const candidateSnapshotsRef = useRef<Array<{ blockId: string; payload: AIAssistantParsePayload }> | null>(null);
  const candidateSnapshots = useMemo(() => {
    const next: Array<{ blockId: string; payload: AIAssistantParsePayload }> = [];
    chatController.messages.forEach((message) => {
      message.blocks.forEach((block) => {
        if (block.kind === 'candidate-set') {
          next.push({ blockId: message.id, payload: block.payload });
        }
      });
    });
    const previous = candidateSnapshotsRef.current;
    if (
      previous
      && previous.length === next.length
      && previous.every((snapshot, index) => (
        snapshot.blockId === next[index].blockId
        && snapshot.payload === next[index].payload
      ))
    ) {
      return previous;
    }
    candidateSnapshotsRef.current = next;
    return next;
  }, [chatController.messages]);

  // 工具页签内容：从消息流收集真实工具调用 trace；工具 chip 点击时按
  // toolCallId 只显示该次调用，未指定时列出全部（空列表回退面板空提示）。
  const formatToolCallTime = (iso: string): string => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? iso
      : date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  };
  const toolCallTracesRef = useRef<AIToolCallTrace[] | null>(null);
  const toolCallTraces = useMemo(() => {
    const next = chatController.messages.flatMap((message) =>
      message.blocks.flatMap((block) => (block.kind === 'tool-call' ? block.toolCalls : [])));
    const previous = toolCallTracesRef.current;
    if (
      previous
      && previous.length === next.length
      && previous.every((toolCall, index) => toolCall === next[index])
    ) {
      return previous;
    }
    toolCallTracesRef.current = next;
    return next;
  }, [chatController.messages]);
  const selectedToolCallId = chatController.inspectorSelection?.toolCallId;
  const visibleToolCalls = useMemo(() => (selectedToolCallId
    ? toolCallTraces.filter((toolCall) => toolCall.id === selectedToolCallId)
    : toolCallTraces), [selectedToolCallId, toolCallTraces]);

  // 侧边栏#6：工具状态中文映射 + 失败详情可见（AIToolCallTrace.errorMessage）。
  const TOOL_CALL_STATUS_LABELS: Record<typeof toolCallTraces[number]['status'], string> = {
    pending: '处理中',
    running: '进行中',
    succeeded: '成功',
    failed: '失败',
    blocked: '已阻止',
  };
  const TOOL_CALL_STATUS_COLORS: Record<typeof toolCallTraces[number]['status'], string> = {
    pending: 'blue',
    running: 'processing',
    succeeded: 'green',
    failed: 'red',
    blocked: 'default',
  };
  const toolsInspectorContent = useMemo(() => (visibleToolCalls.length > 0 ? (
    <Card
      title={selectedToolCallId ? '工具调用详情' : '工具调用记录'}
      extra={<Tag color="green">{visibleToolCalls.length} 次</Tag>}
    >
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        {visibleToolCalls.map((toolCall) => (
          <div key={toolCall.id} data-testid={`ai-inspector-tool-call-${toolCall.id}`}>
            <Paragraph style={{ marginBottom: 4 }}>
              <Text strong>{toolCall.toolName}</Text>
              <Tag style={{ marginLeft: 8 }} color={TOOL_CALL_STATUS_COLORS[toolCall.status]}>
                {TOOL_CALL_STATUS_LABELS[toolCall.status]}
              </Tag>
              {toolCall.externalDataUsed ? <Tag>使用了外部数据</Tag> : null}
            </Paragraph>
            {toolCall.argumentSummary ? (
              <Paragraph type="secondary" style={{ marginBottom: 2 }}>
                输入：{toolCall.argumentSummary}
              </Paragraph>
            ) : null}
            {toolCall.resultSummary ? (
              <Paragraph type="secondary" style={{ marginBottom: 2 }}>
                结果：{toolCall.resultSummary}
              </Paragraph>
            ) : null}
            {toolCall.errorMessage ? (
              <Paragraph type="danger" style={{ marginBottom: 2 }} data-testid="ai-inspector-tool-error">
                失败详情：{toolCall.errorMessage}
              </Paragraph>
            ) : null}
            <Paragraph type="secondary" style={{ marginBottom: 0 }}>
              时间：{formatToolCallTime(toolCall.startedAt)}
              {toolCall.finishedAt ? ` → ${formatToolCallTime(toolCall.finishedAt)}` : ''}
            </Paragraph>
          </div>
        ))}
      </Space>
    </Card>
  ) : undefined), [selectedToolCallId, visibleToolCalls]);

  const evidenceInspectorContent = (
    <>
  <Card
    title="记忆中心"
    extra={(
      <Space size={8}>
        <Tag color={MEMORY_STATUS_META.active.color}>
          已确认 {activeMemoryCards.length}
        </Tag>
        <Tag color={MEMORY_STATUS_META.pending.color}>
          待确认 {pendingMemoryCards.length}
        </Tag>
        <Tag color={MEMORY_STATUS_META.archived.color}>
          已归档 {archivedMemoryCards.length}
        </Tag>
      </Space>
    )}
  >
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      {visibleMemoryCards.length === 0 ? (
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          这里会显示已确认和待确认的长期记忆。
        </Paragraph>
      ) : null}
  
      {pendingMemoryCards.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          title={PENDING_MEMORY_HINT}
          description="待确认内容只参与提醒，确认后才进入正式回看。"
        />
      ) : null}
  
      {visibleMemoryCards.length > 0 ? (
        <Space wrap>
          <Button
            type={memoryFilter === 'all' ? 'primary' : 'default'}
            onClick={() => setMemoryFilter('all')}
            disabled={interactionBusy}
          >
            查看全部
          </Button>
          <Button
            type={memoryFilter === 'pending' ? 'primary' : 'default'}
            onClick={() => setMemoryFilter('pending')}
            disabled={interactionBusy}
          >
            只看待确认
          </Button>
          <Button
            type={memoryFilter === 'active' ? 'primary' : 'default'}
            onClick={() => setMemoryFilter('active')}
            disabled={interactionBusy}
          >
            只看已确认
          </Button>
          <Button
            type={memoryFilter === 'archived' ? 'primary' : 'default'}
            onClick={() => setMemoryFilter('archived')}
            disabled={interactionBusy}
          >
            只看已归档
          </Button>
        </Space>
      ) : null}
  
      {!hasVisibleMemoryCards && visibleMemoryCards.length > 0 ? (
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          当前筛选下没有可显示的记忆卡片。
        </Paragraph>
      ) : null}
  
      {visibleMemorySections.map((section) => (
        section.cards.length > 0 ? (
          <div key={section.title}>
            <Text strong>{section.title}</Text>
            <Space
              orientation="vertical"
              size={12}
              style={{ width: '100%', marginTop: 8 }}
            >
              {section.cards.map((card) => (
                <Card key={card.id} size="small">
                  <Space orientation="vertical" size={10} style={{ width: '100%' }}>
                    <Space wrap>
                      <Text strong>{card.title}</Text>
                      <Tag color={MEMORY_STATUS_META[card.status].color}>
                        {MEMORY_STATUS_META[card.status].label}
                      </Tag>
                      <Tag color="blue">{MEMORY_KIND_LABELS[card.kind]}</Tag>
                      <Tag color={MEMORY_RISK_META[card.riskLevel].color}>
                        {MEMORY_RISK_META[card.riskLevel].label}
                      </Tag>
                      <Tag>{Math.round(card.confidence * 100)}%</Tag>
                      <Tag>{`来源 ${card.sourceRefs.length} 条`}</Tag>
                      {card.lastConfirmedAt ? (
                        <Tag>{`确认于 ${formatDateTimeLabel(card.lastConfirmedAt)}`}</Tag>
                      ) : null}
                      {card.lastUsedAt ? (
                        <Tag>{`最近用于回看 ${formatDateTimeLabel(card.lastUsedAt)}`}</Tag>
                      ) : null}
                    </Space>
                    {memoryEdits[card.id] ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Input
                          data-testid={`ai-memory-title-${card.id}`}
                          value={memoryEdits[card.id].title}
                          onChange={(event) => handleMemoryEditChange(card.id, { title: event.target.value })}
                          disabled={interactionBusy}
                          placeholder="记忆标题"
                        />
                        <Input.TextArea
                          data-testid={`ai-memory-summary-${card.id}`}
                          value={memoryEdits[card.id].summary}
                          onChange={(event) => handleMemoryEditChange(card.id, { summary: event.target.value })}
                          disabled={interactionBusy}
                          rows={4}
                          placeholder="记忆说明"
                        />
                      </Space>
                    ) : (
                      <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                        {card.summary}
                      </Paragraph>
                    )}
                    {card.sourceRefs.length > 0 ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        {card.sourceRefs.map((item, index) => (
                          <div key={`${card.id}:${item.sourceType}:${item.sourceId}:${index}`}>
                            <Space wrap>
                              <Text type="secondary">{item.label}</Text>
                              <Tag>{EVIDENCE_SOURCE_TYPE_LABELS[item.sourceType]}</Tag>
                              {item.date ? <Tag>{item.date}</Tag> : null}
                            </Space>
                            {item.excerpt ? (
                              <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                                片段：{item.excerpt}
                              </Paragraph>
                            ) : null}
                          </div>
                        ))}
                      </Space>
                    ) : null}
                    <Space wrap>
                      {memoryEdits[card.id] ? (
                        <>
                          <Button
                            type="primary"
                            onClick={() => handleUpdateMemoryCard(card.id)}
                            disabled={
                              interactionBusy
                              || !memoryEdits[card.id].title.trim()
                              || !memoryEdits[card.id].summary.trim()
                            }
                            loading={pendingActionKey === `memory-card:update:${card.id}`}
                          >
                            保存记忆
                          </Button>
                          <Button
                            onClick={() => removeMemoryEdit(card.id)}
                            disabled={interactionBusy}
                          >
                            取消编辑
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            aria-label="编辑记忆"
                            onClick={() => handleStartMemoryEdit(card)}
                            disabled={interactionBusy}
                          >
                            编辑记忆
                          </Button>
                          {card.status !== 'active' ? (
                            <Button
                              type="primary"
                              aria-label="确认为已记住"
                              onClick={() => handleActivateMemoryCard(card.id)}
                              disabled={interactionBusy}
                              loading={pendingActionKey === `memory-card:activate:${card.id}`}
                            >
                              确认为已记住
                            </Button>
                          ) : null}
                          {card.status !== 'archived' ? (
                            <Button
                              aria-label="归档"
                              onClick={() => handleArchiveMemoryCard(card.id)}
                              disabled={interactionBusy}
                              loading={pendingActionKey === `memory-card:archive:${card.id}`}
                            >
                              归档
                            </Button>
                          ) : null}
                          <Button
                            danger
                            aria-label="删除"
                            onClick={() => handleDeleteMemoryCard(card.id)}
                            disabled={interactionBusy}
                            loading={pendingActionKey === `memory-card:delete:${card.id}`}
                          >
                            删除
                          </Button>
                        </>
                      )}
                    </Space>
                  </Space>
                </Card>
              ))}
            </Space>
          </div>
        ) : null
      ))}
    </Space>
  </Card>

  <Card title="回看">
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Paragraph type="secondary" style={{ marginBottom: 0 }}>
        基于已确认记忆和近期记录做本地回看。
      </Paragraph>
      <Space.Compact style={{ width: '100%' }}>
        <Input
          aria-label="本地回看输入"
          value={recallQuery}
          onChange={(event) => setRecallQuery(event.target.value)}
          placeholder={RECALL_INPUT_PLACEHOLDER}
          disabled={interactionBusy || isRecalling}
        />
        <Button
          type="primary"
          onClick={handleRecallSearch}
          disabled={!recallQuery.trim() || interactionBusy}
          loading={isRecalling}
        >
          开始回看
        </Button>
      </Space.Compact>
  
      {recallError ? (
        <Alert
          type="error"
          showIcon
          title="本地回看失败"
          description={recallError}
        />
      ) : null}
  
      {recallResult ? (
        <Space orientation="vertical" size={12} style={{ width: '100%' }}>
          {recallSummary ? (
            <Card size="small" title="回看可信度">
              <Space orientation="vertical" size={10} style={{ width: '100%' }}>
                <Space wrap>
                  <Tag color={RECALL_CONFIDENCE_META[recallSummary.confidence].color}>
                    {RECALL_CONFIDENCE_META[recallSummary.confidence].label}
                  </Tag>
                  <Tag>{recallSummary.dominantSourceLabel}</Tag>
                  <Tag>{`已确认记忆 ${recallSummary.confirmedMemoryCount} 条`}</Tag>
                  <Tag>{`历史记录 ${recallSummary.historyEvidenceCount} 条`}</Tag>
                  <Tag>{`来源引用 ${recallSummary.citationCount} 条`}</Tag>
                </Space>
                <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                  {recallSummary.rationale}
                </Paragraph>
                <Alert
                  type={RECALL_DOMINANT_SOURCE_ALERT_META[recallSummary.dominantSource].type}
                  showIcon
                  title={RECALL_DOMINANT_SOURCE_ALERT_META[recallSummary.dominantSource].message}
                  description={recallSummary.boundaryHint}
                />
              </Space>
            </Card>
          ) : null}
          <Card size="small">
            <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
              {recallResult.answer}
            </Paragraph>
          </Card>
  
          {recallResult.matchedEvidence.length > 0 ? (
            <Space orientation="vertical" size={10} style={{ width: '100%' }}>
              {recallMemoryEvidence.length > 0 ? (
                <div>
                  <Text strong>回看中的已确认记忆</Text>
                  <Space orientation="vertical" size={10} style={{ width: '100%', marginTop: 8 }}>
                    {recallMemoryEvidence.map((item) => (
                      <Card key={item.id} size="small">
                        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                          <Space wrap>
                            <Text strong>{item.title}</Text>
                            <Tag color="green">{EVIDENCE_SOURCE_TYPE_LABELS[item.sourceType]}</Tag>
                            {item.date ? <Tag>{item.date}</Tag> : null}
                          </Space>
                          <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                            {item.summary}
                          </Paragraph>
                          {item.excerpt ? (
                            <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                              依据片段：{item.excerpt}
                            </Paragraph>
                          ) : null}
                        </Space>
                      </Card>
                    ))}
                  </Space>
                </div>
              ) : null}
  
              {recallHistoryEvidence.length > 0 ? (
                <div>
                  <Text strong>历史记录摘要</Text>
                  <Space orientation="vertical" size={10} style={{ width: '100%', marginTop: 8 }}>
                    {recallHistoryEvidence.map((item) => (
                      <Card key={item.id} size="small">
                        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                          <Space wrap>
                            <Text strong>{`来源条目：${item.title}`}</Text>
                            <Tag>{EVIDENCE_SOURCE_TYPE_LABELS[item.sourceType]}</Tag>
                            {item.date ? <Tag>{item.date}</Tag> : null}
                          </Space>
                          <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                            {item.summary}
                          </Paragraph>
                          {item.excerpt ? (
                            <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                              依据片段：{item.excerpt}
                            </Paragraph>
                          ) : null}
                        </Space>
                      </Card>
                    ))}
                  </Space>
                </div>
              ) : null}
  
              {recallResult.citations.length > 0 ? (
                <Card size="small" title="来源引用">
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {recallResult.citations.map((citation, index) => (
                      <div key={citation.evidenceId}>
                        <Space wrap>
                          <Text strong>{`${index + 1}. ${citation.label}`}</Text>
                          <Tag>{EVIDENCE_SOURCE_TYPE_LABELS[citation.sourceType]}</Tag>
                          {citation.date ? <Tag>{citation.date}</Tag> : null}
                        </Space>
                        {citation.excerpt ? (
                          <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                            {citation.excerpt}
                          </Paragraph>
                        ) : null}
                      </div>
                    ))}
                  </Space>
                </Card>
              ) : null}
            </Space>
          ) : null}
        </Space>
      ) : null}
    </Space>
  </Card>
    </>
  );

  const linkageStatusLabel = (() => {
    const selection = chatController.inspectorSelection;
    if (!selection?.proposalId || selection.tab !== 'actions') {
      return null;
    }
    const proposal = chatController.proposals.find((item) => item.id === selection.proposalId);
    return proposal ? `已展开联动详情 · ${proposal.title}` : null;
  })();

  return (
    <div
      className="aiwb-root"
      data-sidebar-open={isDrawerSurface ? undefined : sidebarOpen}
    >
      {!isDrawerSurface ? (
        <ConversationSidebar
          open={sidebarOpen}
          sessions={chatSessions}
          activeSessionId={chatController.activeSession?.id ?? null}
          busy={chatController.chatBusy}
          onSelectSession={(session) => {
            void handleSelectConversation(session);
          }}
          onNewConversation={handleNewConversation}
        />
      ) : null}
      <div className="aiwb-body">
        {statusError ? (
          <div className="aiwb-notice aiwb-notice--error" role="alert">
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">无法读取 AI 状态</span>
              <span className="aiwb-notice__desc">{statusError}</span>
            </span>
          </div>
        ) : null}

        {writeFeedback?.type === 'error' ? (
          <div className="aiwb-notice aiwb-notice--error" role="alert">
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">{writeFeedback.text}</span>
            </span>
          </div>
        ) : null}

        {chatPersistWarning ? (
          <div
            className="aiwb-notice aiwb-notice--error"
            role="alert"
            data-testid="ai-chat-persist-warning"
          >
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">对话记录保存失败</span>
              <span className="aiwb-notice__desc">
                本轮内容已生成并展示，已执行动作的撤销凭据已优先保存；其余记录可重试写入。
              </span>
            </span>
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              data-testid="ai-chat-persist-retry"
              onClick={() => {
                void retryChatPersist();
              }}
            >
              重试保存
            </button>
          </div>
        ) : null}

        {latestUndoableAction ? (
          <div className="aiwb-notice aiwb-notice--success">
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">{latestUndoableAction.label}</span>
              <span className="aiwb-notice__desc">刚刚已自动执行低风险动作。</span>
            </span>
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              onClick={handleUndoLatestAutoAction}
              disabled={pendingActionKey === `undo:auto:${latestUndoableAction.id}`}
            >
              立即撤销
            </button>
          </div>
        ) : null}

        <ChatShell
          inspectorOpen={chatController.inspectorOpen}
          isEmpty={chatController.messages.length === 0}
          clarificationDock={chatPendingClarifications.length > 0 ? (
            <ClarificationDock
              states={chatPendingClarifications}
              onAnswer={chatController.answerClarification}
              busy={chatController.chatBusy}
            />
          ) : undefined}
          scrollSignal={`${chatController.messages.length}:${chatController.chatBusy ? 'busy' : 'idle'}:${chatController.streamVersion}`}
          header={(
            <>
              {!isDrawerSurface ? (
                <button
                  type="button"
                  className="aiwb-sidebar-toggle"
                  data-testid="ai-chat-sidebar-toggle"
                  aria-label={sidebarOpen ? '收起会话侧边栏' : '展开会话侧边栏'}
                  aria-expanded={sidebarOpen}
                  onClick={handleToggleSidebar}
                >
                  <PanelLeftIcon size={16} strokeWidth={2} />
                </button>
              ) : null}
              <ChatInfoBar
                sourceLabel={sourceLabel}
                activeDate={effectiveActiveDate}
                mode={chatRuntimeSettings.mode}
                statusLabel={linkageStatusLabel}
              />
            </>
          )}
        startup={(
          <div className="aiwb-startup" data-testid="ai-chat-startup">
            <p className="aiwb-startup__greeting">今天想让我帮你做点什么？</p>
            <p className="aiwb-startup__hint">
              {sourceLabel
                ? `已结合「${sourceLabel}」的当前上下文，可以直接记录、提问或发起整理。`
                : '可以直接记录、提问、发起整理，或从下面的入口开始。'}
            </p>
            <div className="aiwb-startup__cards">
              <button
                type="button"
                className="aiwb-startup-card"
                aria-label="发起本周复盘"
                onClick={() => handleQuickPhrase('本周复盘')}
              >
                <span className="aiwb-startup-card__icon" aria-hidden="true">
                  <MoonIcon size={20} strokeWidth={2} />
                </span>
                <span className="aiwb-startup-card__body">
                  <span className="aiwb-startup-card__title">本周复盘</span>
                  <span className="aiwb-startup-card__desc">基于最近 7 天真实记录，生成一封带证据的温和复盘，并确认一个小行动。</span>
                </span>
              </button>
              <button
                type="button"
                className="aiwb-startup-card"
                aria-label="开始学业陪跑"
                onClick={() => handleQuickPhrase('学业陪跑')}
              >
                <span className="aiwb-startup-card__icon" aria-hidden="true">
                  <BookIcon size={20} strokeWidth={2} />
                </span>
                <span className="aiwb-startup-card__body">
                  <span className="aiwb-startup-card__title">学业陪跑</span>
                  <span className="aiwb-startup-card__desc">把学习任务拆成可推进的小步骤，随时追问进度和下一步。</span>
                </span>
              </button>
              <button
                type="button"
                className="aiwb-startup-card"
                aria-label="快速记录今天"
                onClick={() => handleQuickPhrase('快速记录')}
              >
                <span className="aiwb-startup-card__icon" aria-hidden="true">
                  <PenLineIcon size={20} strokeWidth={2} />
                </span>
                <span className="aiwb-startup-card__body">
                  <span className="aiwb-startup-card__title">快速记录</span>
                  <span className="aiwb-startup-card__desc">用一段自然语言记下任务、睡眠、饮食和心情，我来整理成候选。</span>
                </span>
              </button>
              <button
                type="button"
                className="aiwb-startup-card"
                aria-label="回看本地记录"
                onClick={() => handleQuickPhrase('本地回看')}
              >
                <span className="aiwb-startup-card__icon" aria-hidden="true">
                  <HistoryIcon size={20} strokeWidth={2} />
                </span>
                <span className="aiwb-startup-card__body">
                  <span className="aiwb-startup-card__title">本地回看</span>
                  <span className="aiwb-startup-card__desc">基于本机记录回答「上周做了什么」，不外发任何数据。</span>
                </span>
              </button>
            </div>
          </div>
        )}
        stream={(
          <ChatMessageList
            messages={chatController.messages}
            proposals={chatController.proposals}
            executions={chatController.executions}
            reflectionLetters={reflectionLetters}
            runtimeMode={chatRuntimeSettings.mode}
            busy={chatController.chatBusy}
            pendingPhases={chatPendingPhases}
            onConfirmAllCandidates={handleConfirmAllCandidates}
            onIgnoreAllCandidates={handleIgnoreAllCandidates}
            onInspect={chatController.openInspector}
            onConfirmProposal={chatController.confirmProposal}
            onRejectProposal={chatController.rejectProposal}
            onUndoExecution={chatController.undoExecution}
            onAnswerClarification={chatController.answerClarification}
            clarificationStatusByQuestionId={chatClarificationStatusByQuestionId}
            onRetry={handleRetryChatMessage}
            onEditUserMessage={handleEditUserMessage}
          />
        )}
        inspector={(
          <InspectorPanel
            open={chatController.inspectorOpen}
            selection={chatController.inspectorSelection}
            candidateSnapshots={candidateSnapshots}
            proposals={chatController.proposals}
            executions={chatController.executions}
            reflectionLetters={reflectionLetters}
            citations={inspectorCitations}
            candidatesContent={candidateInspectorContent}
            evidenceContent={evidenceInspectorContent}
            toolsContent={toolsInspectorContent}
            historyContent={historyInspectorContent}
            onTabSelect={handleInspectorTabSelect}
            onCloseInspector={chatController.closeInspector}
            onConfirmProposal={chatController.confirmProposal}
            onRejectProposal={chatController.rejectProposal}
            onUndoExecution={chatController.undoExecution}
          />
        )}
        composer={(
          <ComposerBar
            value={chatController.composerText}
            model={activeChatModel}
            modelOptions={chatModelOptions}
            modelOptionsLoading={chatModelOptionsState.loading}
            modelOptionsError={chatModelOptionsState.error}
            modelOptionsNotConfigured={chatModelOptionsState.notConfigured}
            modelProviderLabel={providerPreset?.label}
            reasoningEffort={chatReasoningEffort}
            toolState={chatToolState}
            quickPhrases={CHAT_COMPOSER_QUICK_PHRASES}
            busy={chatController.chatBusy}
            focusSignal={composerFocusSignal}
            placeholder={activeEntryContext
              ? `请结合当前${sourceLabel ?? '页面'}上下文，帮我记录、回看或调整今天和明天的安排：`
              : '继续追问，或输入指令（如：把周五的任务移到上午）...'}
            onChange={handleChatComposerChange}
            onSend={handleSendComposerMessage}
            onModelChange={handleChatModelChange}
            onModelOptionsRefresh={chatModelOptionsState.refresh}
            onReasoningEffortChange={handleChatReasoningEffortChange}
            onToolStateChange={handleChatToolStateChange}
            onQuickPhrase={handleQuickPhrase}
            onClearContext={chatController.clearContext}
          />
        )}
        />
      </div>
      <ReflectionConsentModal
        open={reflectionConsentOpen}
        pack={reflectionConsentPack}
        providerModel={activeChatModel}
        loading={reflectionBusy}
        onConfirm={handleReflectionConsentConfirm}
        onCancel={() => setReflectionConsentOpen(false)}
      />
    </div>
  );
};

export default AIAssistantPage;
