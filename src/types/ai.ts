import type {
  AIConnectionValidationErrorCode,
  AIProviderKind,
  AIProviderPreset,
  AIProviderReadiness,
  AIValidationSurface,
} from '../shared/ai/providerTypes';
import type {
  DietFeeling,
  FoodSource,
  SleepQuality,
  TaskQuadrant,
  TaskScene,
  TaskStatus,
} from '../types';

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
}

export interface AIAssistantClarificationQuestion {
  id: string;
  question: string;
  selectionMode: AIAssistantClarificationSelectionMode;
  options: AIAssistantClarificationOption[];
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
  | 'systemSummary';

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

export type AIAssistantIntent = 'capture' | 'recall' | 'coach';
export type AIAssistantLaunchIntent = 'parse' | 'recall' | 'coach';

export type AIAssistantEntrySource =
  | 'ai-assistant'
  | 'daily-summary'
  | 'task-manager'
  | 'calendar'
  | 'weekly-review'
  | 'health-record'
  | 'diet-record';

export type AIAssistantTaskManagerView =
  | 'table'
  | 'kanban'
  | 'quadrant'
  | 'calendar'
  | 'gantt'
  | 'progress';

export interface AIAssistantDailySummarySourceState {
  activeDate: string;
}

export interface AIAssistantTaskManagerSourceState {
  activeView: AIAssistantTaskManagerView;
  activeDate: string;
}

export interface AIAssistantCalendarSourceState {
  viewedDate: string;
}

export interface AIAssistantWeeklyReviewSourceState {
  weekStartDate: string;
}

export interface AIAssistantDietRecordSourceState {
  selectedDate: string;
}

export interface AIAssistantHealthRecordSourceState {
  selectedDate: string;
  activeSection: 'sleep' | 'diet';
}

export interface AIAssistantSourceStateMap {
  'ai-assistant': undefined;
  'daily-summary': AIAssistantDailySummarySourceState;
  'task-manager': AIAssistantTaskManagerSourceState;
  calendar: AIAssistantCalendarSourceState;
  'weekly-review': AIAssistantWeeklyReviewSourceState;
  'health-record': AIAssistantHealthRecordSourceState;
  'diet-record': AIAssistantDietRecordSourceState;
}

type AIAssistantSourceStateFor<T extends AIAssistantEntrySource> = AIAssistantSourceStateMap[T];

interface AIAssistantLaunchRequestBase<T extends AIAssistantEntrySource> {
  source: T;
  currentPage: string;
  sourceLabel: string;
  description: string;
  initialIntent?: AIAssistantLaunchIntent;
  suggestedInput?: string;
  contextSummary?: string;
  activeDate?: string;
}

type AIAssistantLaunchRequestBySource<T extends AIAssistantEntrySource> =
  AIAssistantLaunchRequestBase<T>
  & (undefined extends AIAssistantSourceStateFor<T>
    ? { sourceState?: undefined }
    : { sourceState: AIAssistantSourceStateFor<T> });

export type AIAssistantLaunchRequest<T extends AIAssistantEntrySource = AIAssistantEntrySource> =
  T extends AIAssistantEntrySource ? AIAssistantLaunchRequestBySource<T> : never;

export type AIAssistantEntryContext<T extends AIAssistantEntrySource = AIAssistantEntrySource> =
  AIAssistantLaunchRequest<T> & {
  requestId: string;
};

export type AIAssistantSurfaceMode = 'drawer' | 'workbench';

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

export interface AIAssistantParseContext {
  currentDate: string;
  timezone: string;
  weekStartDate?: string;
  weekEndDate?: string;
  activeDate?: string;
  dailyWaterGoal?: number;
  currentPage?: string;
  sourceLabel?: string;
  sourceIntent?: string;
  contextSummary?: string;
  recentWellnessDigest?: string;
}

export interface AIAssistantParseInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  enableStreaming?: boolean;
  input: string;
  context: AIAssistantParseContext;
}

export interface AIAssistantCoachContext {
  currentDate: string;
  timezone: string;
  currentPage?: string;
  sourceLabel?: string;
  sourceIntent?: string;
  contextSummary?: string;
}

export interface AIAssistantCoachInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  enableStreaming?: boolean;
  input: string;
  context: AIAssistantCoachContext;
  contextPack: AIAssistantContextPack;
}

export type AIAssistantParseErrorCode =
  | AIConnectionValidationErrorCode
  | 'missing-input'
  | 'invalid-json'
  | 'invalid-schema';

export interface AIAssistantParseError {
  code: AIAssistantParseErrorCode;
  statusCode?: number;
  retryable: boolean;
  message: string;
}

export type AIAssistantCoachErrorCode = AIAssistantParseErrorCode;

export interface AIAssistantCoachError {
  code: AIAssistantCoachErrorCode;
  statusCode?: number;
  retryable: boolean;
  message: string;
}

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

export type AIAssistantParseRequest = AIAssistantParseInput;
export type AIAssistantParseResponse = AIAssistantParseResult;
export type AIAssistantCoachRequest = AIAssistantCoachInput;
export type AIAssistantCoachResultResponse = AIAssistantCoachResponse;
