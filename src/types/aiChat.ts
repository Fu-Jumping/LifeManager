// src/types/aiChat.ts
// AI 对话会话、消息块、工具调用轨迹、动作提案/执行、澄清与模型运行配置类型定义。

import type {
  AIConnectionValidationErrorCode,
  AIProviderKind,
  AIProviderPreset,
  AIProviderReadiness,
  AIValidationSurface,
} from '../shared/ai/providerTypes';
import type { AIQuickTaskModeId } from '../shared/ai/quickTaskModes';
import type {
  DietFeeling,
  FoodSource,
  SleepQuality,
  TaskQuadrant,
  TaskScene,
  TaskStatus,
} from './index';
import type { AIAssistantEntrySource } from './aiEntry';
import type {
  AgentClarificationActionKind,
  AgentExportArtifact,
} from './aiAgent';

export interface AIAssistantDateRange {
  /** ISO 本地日期 YYYY-MM-DD。 */
  startDate: string;
  /** ISO 本地日期 YYYY-MM-DD，恒 >= startDate。 */
  endDate: string;
  /** 含首尾的自然日天数，恒 >= 2。 */
  days: number;
}

export interface AIAssistantRecurringRule {
  frequency: 'daily' | 'weekly' | 'monthly';
  interval: number;
  byDay?: number[];
}

export type AIRouteId =
  | 'weekly-reflection'
  | 'external-search-strong'
  | 'action-proposals'
  | 'writing'
  | 'local-query'
  | 'external-search-weak'
  | 'emotional-support'
  | 'advice'
  | 'recall'
  | 'followup-inherit'
  | 'capture';

export type AIAssistantTaskScene = TaskScene | 'habit';

export interface AIAssistantTaskCandidate {
  title: string;
  description?: string;
  planDate?: string;
  estimatedMinutes?: number;
  startTime?: string;
  endTime?: string;
  color?: string;
  scene?: AIAssistantTaskScene;
  quadrant?: TaskQuadrant;
  status?: TaskStatus;
  isDailyPlan: boolean;
  recurringPhrase?: string;
  recurring?: AIAssistantRecurringRule;
  dateRangePhrase?: string;
  dateRange?: AIAssistantDateRange;
}

export interface AIAssistantTaskUpdateCandidate {
  targetHint: string;
  selectedTaskId?: string;
  title?: string;
  description?: string;
  planDate?: string;
  estimatedMinutes?: number;
  startTime?: string;
  endTime?: string;
  color?: string;
  scene?: AIAssistantTaskScene;
  quadrant?: TaskQuadrant;
  status?: TaskStatus;
}

export type AIAssistantProjectProgressMode =
  | 'delta'
  | 'absolute'
  | 'pause'
  | 'complete'
  | 'resume';

export interface AIAssistantProjectProgressCandidate {
  targetHint: string;
  selectedTaskId?: string;
  mode: AIAssistantProjectProgressMode;
  value?: number;
  note?: string;
}

export interface AIAssistantTextAppendDraft {
  appendText: string;
  showInLibrary?: boolean;
}

export interface AIAssistantWeeklyReviewDraft {
  contentAppend?: string;
  nextWeekPlanAppend?: string;
  weekTarget?: 'current' | 'previous';
}

export interface AIAssistantSleepNapCandidate {
  startTime?: string;
  endTime?: string;
  duration?: number;
  note?: string;
}

export interface AIAssistantSleepCandidate {
  date?: string;
  bedtime?: string;
  wakeTime?: string;
  note?: string;
  quality?: SleepQuality;
  tags?: string[];
  sleepLatencyMinutes?: number;
  nightAwakenings?: number;
  wakeEnergy?: 1 | 2 | 3 | 4 | 5;
  naps?: AIAssistantSleepNapCandidate[];
}

export interface AIAssistantFocusCandidate {
  date?: string;
  startTime?: string;
  endTime?: string;
  duration?: number;
  tag?: string;
  content?: string;
  taskTargetHint?: string;
  selectedTaskId?: string;
  habitTargetHint?: string;
  selectedHabitId?: string;
  isConcurrent?: boolean;
}

export interface AIAssistantDietCandidate {
  date?: string;
  time?: string;
  mealType?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  name: string;
  quantityText?: string;
  icons?: string[];
  tags?: FoodSource[];
  feeling?: DietFeeling;
  cost?: number;
}

export interface AIAssistantHabitRecordCandidate {
  habitTargetHint: string;
  selectedHabitId?: string;
  date?: string;
  value?: number;
  note?: string;
}

export type AIAssistantHabitType = 'boolean' | 'count' | 'time';
export type AIAssistantHabitFrequencyType = 'daily' | 'weekly' | 'monthly' | 'custom';
export type AIAssistantHabitTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'any';

export interface AIAssistantHabitCandidate {
  title: string;
  type: AIAssistantHabitType;
  goal: number;
  unit: string;
  frequency: {
    type: AIAssistantHabitFrequencyType;
    days?: number[];
    interval?: number;
  };
  timeOfDay?: AIAssistantHabitTimeOfDay;
  initialRecord?: {
    date?: string;
    value?: number;
    note?: string;
  } | null;
}

export interface AIAssistantWaterIntakeCandidate {
  amount: number;
  time?: string;
}

export interface AIAssistantWaterCandidate {
  date?: string;
  goal?: number;
  intakes: AIAssistantWaterIntakeCandidate[];
}

export type AIAssistantClarificationSelectionMode = 'single' | 'multiple';

export interface AIAssistantClarificationOption {
  id: string;
  label: string;
  contextAppend: string;
  actionKind?: AgentClarificationActionKind;
}

export interface AIAssistantClarificationQuestion {
  id: string;
  question: string;
  selectionMode: AIAssistantClarificationSelectionMode;
  options: AIAssistantClarificationOption[];
}

export type AIClarificationKind =
  | 'target-choice'
  | 'field-missing'
  | 'risk-confirm'
  | 'intent-confirm'
  | 'freeform-followup';

export type AIClarificationStatus = 'pending' | 'answered' | 'dismissed';

export interface AIClarificationState {
  id: string;
  kind: AIClarificationKind;
  question: AIAssistantClarificationQuestion;
  relatedProposalIds: string[];
  relatedCandidatePaths: string[];
  status: AIClarificationStatus;
  allowFreeform: boolean;
  originTurnText?: string;
  selectedOptionIds?: string[];
  freeformAnswer?: string;
  answeredAt?: string;
  dismissedAt?: string;
}

export type AIMemoryKind =
  | 'preference'
  | 'routine'
  | 'long_term_goal'
  | 'academic_context'
  | 'recurring_blocker'
  | 'effective_method'
  | 'stable_constraint';

export type AIMemoryStatus = 'pending' | 'active' | 'archived';
export type AIMemoryRiskLevel = 'low' | 'medium' | 'high';

export type AIMemoryEvidenceSourceType =
  | 'memory'
  | 'task'
  | 'journal'
  | 'weeklyReview'
  | 'sleepRecord'
  | 'dietRecord'
  | 'waterRecord'
  | 'course'
  | 'wellness'
  | 'habit'
  | 'focus'
  | 'semester'
  | 'countdown'
  | 'note'
  | 'systemSummary'
  | 'web';

export interface AIAssistantNoteEvidenceInput {
  path: string;
  title: string;
  excerpt: string;
  modifiedTime?: string;
}

export interface AIMemoryEvidenceRef {
  sourceType: AIMemoryEvidenceSourceType;
  sourceId: string;
  label: string;
  date?: string;
  excerpt?: string;
}

export interface AIMemoryDraft {
  kind: AIMemoryKind;
  title: string;
  summary: string;
  confidence: number;
  riskLevel: AIMemoryRiskLevel;
  sourceRefs: AIMemoryEvidenceRef[];
}

export type AIMemoryCardUpdatePatch = Partial<Pick<
  AIMemoryDraft,
  'title' | 'summary'
>>;

export interface AIMemoryCard extends AIMemoryDraft {
  id: string;
  status: AIMemoryStatus;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  lastConfirmedAt: string | null;
  lastUsedAt: string | null;
}

export interface AIAssistantContextEvidence {
  id: string;
  sourceType: AIMemoryEvidenceSourceType;
  sourceId: string;
  title: string;
  summary: string;
  date?: string;
  excerpt?: string;
  memoryId?: string;
  score?: number;
}

export interface AIAssistantContextPack {
  source: AIAssistantEntrySource;
  activeDate?: string;
  summary: string;
  activeMemories: AIMemoryCard[];
  evidence: AIAssistantContextEvidence[];
}

export interface AIAssistantCitation {
  evidenceId: string;
  label: string;
  sourceType: AIMemoryEvidenceSourceType;
  sourceId: string;
  date?: string;
  excerpt?: string;
}

export type AIAssistantRecallConfidence = 'high' | 'medium' | 'low';

export type AIAssistantRecallDominantSource =
  | 'confirmed-memory'
  | 'history-only'
  | 'mixed'
  | 'none';

export interface AIAssistantRecallSummary {
  confidence: AIAssistantRecallConfidence;
  confidenceLabel: string;
  dominantSource: AIAssistantRecallDominantSource;
  dominantSourceLabel: string;
  confirmedMemoryCount: number;
  historyEvidenceCount: number;
  citationCount: number;
  rationale: string;
  boundaryHint: string;
}

export interface AIAssistantRecallResult {
  query: string;
  answer: string;
  summary: AIAssistantRecallSummary;
  citations: AIAssistantCitation[];
  matchedEvidence: AIAssistantContextEvidence[];
}

export interface AIAssistantCoachResult {
  summary: string;
  suggestions: string[];
  clarifications: string[];
  taskCandidates: AIAssistantTaskCandidate[];
  taskUpdates: AIAssistantTaskUpdateCandidate[];
  memoryDrafts: AIMemoryDraft[];
}

export interface AIAssistantParsePayload {
  clarifications: string[];
  clarificationQuestions: AIAssistantClarificationQuestion[];
  tasks: AIAssistantTaskCandidate[];
  taskUpdates: AIAssistantTaskUpdateCandidate[];
  projectProgressCandidates?: AIAssistantProjectProgressCandidate[];
  dailySummaryDraft: AIAssistantTextAppendDraft | null;
  weeklyReviewDraft: AIAssistantWeeklyReviewDraft | null;
  sleepCandidate: AIAssistantSleepCandidate | null;
  focusCandidates: AIAssistantFocusCandidate[];
  dietCandidates: AIAssistantDietCandidate[];
  habitRecordCandidates: AIAssistantHabitRecordCandidate[];
  habitCandidates: AIAssistantHabitCandidate[];
  waterCandidate: AIAssistantWaterCandidate | null;
  memoryDrafts?: AIMemoryDraft[];
  unclassifiedText: string;
}

export type AIChatPendingCandidateKind =
  | 'tasks'
  | 'taskUpdates'
  | 'dietCandidates'
  | 'sleepCandidate'
  | 'waterCandidate'
  | 'habitCandidates'
  | 'habitRecordCandidates'
  | 'focusCandidates'
  | 'projectProgressCandidates'
  | 'weeklyReviewDraft'
  | 'memoryDrafts';

export interface AIChatPendingCandidateRef {
  kind: AIChatPendingCandidateKind;
  index: number;
  payload: unknown;
  summary: string;
  createdAt: string;
}

export type AIAssistantParseErrorCode =
  | AIConnectionValidationErrorCode
  | 'missing-input'
  | 'invalid-json'
  | 'invalid-schema'
  | 'busy'
  | 'cancelled';

export interface AIAssistantParseError {
  code: AIAssistantParseErrorCode;
  statusCode?: number;
  retryable: boolean;
  message: string;
}

export type AIAssistantCoachErrorCode = AIAssistantParseErrorCode;
export type AIAssistantCoachError = AIAssistantParseError;

export interface AIAssistantParseResultBase {
  providerPreset: AIProviderPreset;
  providerKind: AIProviderKind;
  normalizedBaseUrl: string;
  normalizedModel: string;
  surface: AIValidationSurface;
  readiness: AIProviderReadiness;
  parsedAt: string;
  latencyMs: number;
  message: string;
  warnings: string[];
  reasoning?: string;
  parsed: AIAssistantParsePayload;
}

export interface AIAssistantParseSuccessResult extends AIAssistantParseResultBase {
  ok: true;
  error: null;
}

export interface AIAssistantParseFailureResult extends AIAssistantParseResultBase {
  ok: false;
  error: AIAssistantParseError;
}

export type AIAssistantParseResult =
  | AIAssistantParseSuccessResult
  | AIAssistantParseFailureResult;

export interface AIAssistantCoachResultBase {
  providerPreset: AIProviderPreset;
  providerKind: AIProviderKind;
  normalizedBaseUrl: string;
  normalizedModel: string;
  surface: AIValidationSurface;
  readiness: AIProviderReadiness;
  coachedAt: string;
  latencyMs: number;
  message: string;
  warnings: string[];
  reasoning?: string;
  coached: AIAssistantCoachResult;
}

export interface AIAssistantCoachSuccessResult extends AIAssistantCoachResultBase {
  ok: true;
  error: null;
}

export interface AIAssistantCoachFailureResult extends AIAssistantCoachResultBase {
  ok: false;
  error: AIAssistantCoachError;
}

export type AIAssistantCoachResponse =
  | AIAssistantCoachSuccessResult
  | AIAssistantCoachFailureResult;

export interface AIFreeformChatHistoryEntry {
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
}

export type AIChatMessageRole = 'user' | 'assistant' | 'system';
export type AIChatMessageStatus = 'complete' | 'streaming' | 'failed';

export interface AIChatSession {
  id: string;
  title: string;
  source: AIAssistantEntrySource;
  topicKey?: string;
  assistantProfileId?: string;
  activeDate?: string;
  runtimeSettings?: AIModelRuntimeSettings;
  toolState?: AIAssistantDefaultToolState;
  clarifications?: AIClarificationState[];
  lastPendingCandidates?: AIChatPendingCandidateRef[];
  lastRouteId?: AIRouteId | null;
  contextClearedAt?: string | null;
  pinned?: boolean;
  pinnedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export type AIActionRiskLevel = 'low' | 'medium' | 'high' | 'blocked';
export type AIActionExecutionMode = 'auto' | 'confirm' | 'blocked';
export type AIActionProposalStatus =
  | 'pending'
  | 'executed'
  | 'rejected'
  | 'failed'
  | 'undone'
  | 'blocked';

export interface AIToolCallTrace {
  id: string;
  toolName: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'blocked';
  startedAt: string;
  finishedAt?: string;
  step?: number;
  argumentSummary?: string;
  resultSummary?: string;
  errorMessage?: string;
  externalDataUsed?: boolean;
}

export type AIChatBlock =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string; step?: number }
  | { kind: 'analysis-summary'; title: string; summary: string }
  | { kind: 'citations'; citations: AIAssistantCitation[] }
  | { kind: 'candidate-set'; payload: AIAssistantParsePayload }
  | { kind: 'action-proposal'; proposalIds: string[] }
  | { kind: 'execution-status'; executionIds: string[] }
  | { kind: 'clarification'; questions: AIAssistantClarificationQuestion[] }
  | { kind: 'tool-call'; toolCalls: AIToolCallTrace[]; step?: number }
  | { kind: 'reflection-letter'; letterId: string }
  | { kind: 'export-artifact'; artifact: AgentExportArtifact }
  | { kind: 'warning'; warnings: string[] };

export interface AIAttachedLocalRef {
  id: string;
  kind: 'task' | 'course' | 'health' | 'project' | 'note' | 'journal';
  title: string;
  subtitle?: string;
  date?: string;
  excerpt?: string;
}

export interface AIMessageMetricItem {
  label: string;
  value: string;
  hint?: string;
}

export interface AIChatMessageQuickMode {
  id: AIQuickTaskModeId;
  label: string;
  skillName: string;
}

export interface AIChatMessage {
  id: string;
  sessionId: string;
  role: AIChatMessageRole;
  createdAt: string;
  text?: string;
  blocks: AIChatBlock[];
  status: AIChatMessageStatus;
  errorMessage?: string;
  contextExcluded?: boolean;
  clearedAt?: string | null;
  streamStatus?: string;
  quickMode?: AIChatMessageQuickMode;
  attachedRefs?: AIAttachedLocalRef[];
  metrics?: AIMessageMetricItem[];
  durationMs?: number;
}

export interface AIActionPreview {
  targetLabel: string;
  fieldChanges: Array<{
    field: string;
    label: string;
    before: string | null;
    after: string | null;
  }>;
  impactSummary?: string;
}

export interface AIActionProposal {
  id: string;
  sessionId: string;
  messageId: string;
  toolName: string;
  title: string;
  summary: string;
  arguments: unknown;
  preview?: AIActionPreview;
  riskLevel: AIActionRiskLevel;
  executionMode: AIActionExecutionMode;
  confidence: number;
  targetRefs: AIMemoryEvidenceRef[];
  createdAt: string;
  status: AIActionProposalStatus;
  failureMessage?: string;
  clearedAt?: string | null;
}

export interface AIActionExecution {
  id: string;
  proposalId: string;
  sessionId?: string;
  messageId?: string;
  runId?: string;
  executedAt: string;
  executor: 'auto' | 'user-confirmed';
  commandName: string;
  resultSummary: string;
  undoAvailable: boolean;
  undoPayload?: unknown;
  undoneAt?: string;
  failureMessage?: string;
  clearedAt?: string | null;
}

export type AIModelRuntimeMode = 'fast' | 'standard' | 'deep' | 'custom';

export type AIModelReasoningEffort = 'default' | 'low' | 'medium' | 'high';

export type AIReplyLength = 'concise' | 'balanced' | 'detailed';

export interface AIModelRuntimeSettings {
  mode: AIModelRuntimeMode;
  model: string;
  modelSource?: 'global' | 'session-override';
  providerPreset?: AIProviderPreset;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  contextWindow?: number;
  streaming?: boolean;
  reasoningEffort?: AIModelReasoningEffort;
  replyLength?: AIReplyLength;
  autoCollapseThinking?: boolean;
  customParameters?: Record<string, unknown>;
}

export interface AIAssistantDefaultToolState {
  localRecords: boolean;
  webSearch: boolean;
  knowledgeBase: boolean;
  mcp: boolean;
}

export interface AIAssistantProfile {
  id: string;
  name: string;
  systemPrompt: string;
  defaultRuntimeSettings: AIModelRuntimeSettings;
  defaultToolState: AIAssistantDefaultToolState;
  createdAt: string;
  updatedAt: string;
}

export type AIExternalToolKind =
  | 'localRecords'
  | 'webSearch'
  | 'knowledgeBase'
  | 'mcp';

export type AIExternalToolPrivacyMode =
  | 'local-only'
  | 'send-user-query-only'
  | 'confirm-before-sending-local-context';

export interface AIExternalToolConfig {
  id: string;
  kind: AIExternalToolKind;
  name: string;
  enabled: boolean;
  privacyMode: AIExternalToolPrivacyMode;
}

export type AIWebSearchPath = 'model-native' | 'tavily-like';

export interface AIWebSearchResultItem {
  url: string;
  title: string;
  snippet: string;
  fetchedAt: string;
}

export type AIKnowledgeSourceKind = 'local-records' | 'file' | 'url';

export type AIMcpServerTransport = 'stdio' | 'http';
