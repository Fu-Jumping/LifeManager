import type {
  AIConnectionValidationErrorCode,
  AIProviderKind,
  AIProviderPreset,
  AIProviderReadiness,
  AIValidationSurface,
} from '../shared/ai/providerTypes';
import type { AIAssistantDateRange } from '../shared/ai/dateRangePhraseLexicon';
import type { AIAssistantRecurringRule } from '../shared/ai/recurringPhraseLexicon';
import type { AIRouteId } from '../services/aiIntentRouting';
import type {
  DietFeeling,
  FoodSource,
  ReflectionDataStatus,
  ReflectionLetter,
  ReflectionLetterDimension,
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
  /** 模型原样透传的周期短语（「每隔一天」「每两周」「工作日」），本地词法换算，禁止模型自算。 */
  recurringPhrase?: string;
  /** 本地 parseRecurringPhrase 换算结果；phrase 解析失败时为空。 */
  recurring?: AIAssistantRecurringRule;
  /** 模型原样透传的有限区间短语（「11月12日到15日」「连续四天」），本地词法换算，禁止模型自算。 */
  dateRangePhrase?: string;
  /** 本地 parseDateRangePhrase 换算结果；phrase 解析失败时为空。与 recurring 互斥。 */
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
  /** 周回顾追加目标周：缺省视为当前周；previous 表示上周（如「上周的周回顾帮我补一句」）。 */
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
  /** 数量文本（「两碗」「一大杯」），候选层字段；确认写入时折入 DietRecord.name。 */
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
  /**
   * 澄清发起时所在轮次的用户原始输入（可选，additive）。
   * 外搜确认澄清用它支撑「回答后自动重发原查询」的闭环；旧会话数据无此字段。
   */
  originTurnText?: string;
  selectedOptionIds?: string[];
  freeformAnswer?: string;
  answeredAt?: string;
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

/**
 * 笔记证据入参（2026-11-17 历史材料读取轮）：由调用方经 notesAPI 异步取回后
 * 传入证据包构建（构建函数保持纯函数）；笔记无可靠业务日期，date 刻意可选。
 */
export interface AIAssistantNoteEvidenceInput {
  /** 笔记相对路径（如「学习/考研复习计划.md」）。 */
  path: string;
  /** 展示标题（文件名去扩展名）。 */
  title: string;
  /** 正文摘录（服务层已截断，建议 ≤200 字）。 */
  excerpt: string;
  /** 文件修改时间（ISO，可选；仅展示用，不参与日期区间过滤）。 */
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

export type AIAssistantIntent = 'capture' | 'recall' | 'coach';
export type AIAssistantLaunchIntent = 'parse' | 'recall' | 'coach' | 'weekly-reflection';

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
  /**
   * 会话上次活跃日期（包3 G7 跨天对话）：与 currentDate 不同时提示词渲染
   * 「会话隔了几天」块——相对日期词以当前锚点为准，前文对象沿用绝对日期。
   */
  sessionLastActiveDate?: string;
  dailyWaterGoal?: number;
  currentPage?: string;
  sourceLabel?: string;
  sourceIntent?: string;
  contextSummary?: string;
  recentWellnessDigest?: string;
}

/**
 * 会话级候选池条目（2026-10-25 立项计划 S1）：上一轮未确认候选的引用——
 * 原始载荷供本地确定性补全（S4 空字段沿用），summary 供提示词渲染（S3）。
 * 会话实体上的 lastPendingCandidates 只是恢复快照，内存态池为准。
 */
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
  /** 候选在本轮载荷内的序号（同轮定位）。 */
  index: number;
  /** 原始候选载荷（JSON 兼容，确定性补全消费）。 */
  payload: unknown;
  /** 渲染用紧凑摘要（≤200 字）。 */
  summary: string;
  createdAt: string;
}

export interface AIAssistantParseInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  enableStreaming?: boolean;
  reasoningEffort?: AIModelReasoningEffort;
  input: string;
  context: AIAssistantParseContext;
  /** 多轮指代消解（MT02）：近期会话历史，仅用于提示词理解上下文。 */
  chatHistory?: AIFreeformChatHistoryEntry[];
  /** 会话级候选池（S3）：上一轮未确认候选注入提示词，支撑跨轮字段沿用。 */
  recentCandidates?: AIChatPendingCandidateRef[];
}

export interface AIAssistantCoachContext {
  currentDate: string;
  timezone: string;
  currentPage?: string;
  sourceLabel?: string;
  sourceIntent?: string;
  contextSummary?: string;
  /** 今日饮水的确定性快照（C20）：证据行截断时提示词仍保有当日绝对量。 */
  todayWater?: { recordedMl: number; goalMl: number | null };
  /** 今日专注的确定性快照（C23）：当日 focusLogs 有效时长求和与段数；无记录不传。 */
  todayFocus?: { totalMinutes: number; sessionCount: number };
  /** 今日睡眠的确定性快照（C23）：当日 sleepRecord 摘要；无记录不传。 */
  todaySleep?: {
    bedTime: string;
    wakeTime: string;
    durationMinutes: number;
    quality: number | null;
  };
}

export interface AIAssistantCoachInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  enableStreaming?: boolean;
  reasoningEffort?: AIModelReasoningEffort;
  input: string;
  context: AIAssistantCoachContext;
  contextPack: AIAssistantContextPack;
  /** 可选多轮对话历史（第 4 批 M5）：近期未排除上下文的对话文本，缺省保持旧单轮语义。 */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export type AIAssistantParseErrorCode =
  | AIConnectionValidationErrorCode
  | 'missing-input'
  | 'invalid-json'
  | 'invalid-schema'
  | 'cancelled';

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
  /** 推理模型返回的思考文本（provider 捕获，缺省表示本轮没有思考内容）。 */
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
  /** 推理模型返回的思考文本（provider 捕获，缺省表示本轮没有思考内容）。 */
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

export type AIAssistantParseRequest = AIAssistantParseInput;
export type AIAssistantParseResponse = AIAssistantParseResult;
export type AIAssistantCoachRequest = AIAssistantCoachInput;

export interface AIFreeformChatContext {
  currentDate: string;
  timezone: string;
  currentPage?: string;
  sourceLabel?: string;
  contextSummary?: string;
}

export interface AIFreeformChatHistoryEntry {
  role: 'user' | 'assistant';
  content: string;
  /**
   * 消息创建时间（包3 G7，可选）：parse 链路提示词据此为近期对话标注日期，
   * 支撑跨天指代理解；freeform 通道 normalizeHistory 忽略该字段（向后兼容）。
   */
  createdAt?: string;
}

export interface AIFreeformChatInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  enableStreaming?: boolean;
  reasoningEffort?: AIModelReasoningEffort;
  input: string;
  history: AIFreeformChatHistoryEntry[];
  context: AIFreeformChatContext;
}

export type AIFreeformChatErrorCode = AIAssistantParseErrorCode;

export interface AIFreeformChatError {
  code: AIFreeformChatErrorCode;
  statusCode?: number;
  retryable: boolean;
  message: string;
}

export interface AIFreeformChatResultBase {
  providerPreset: AIProviderPreset;
  providerKind: AIProviderKind;
  normalizedBaseUrl: string;
  normalizedModel: string;
  surface: AIValidationSurface;
  readiness: AIProviderReadiness;
  repliedAt: string;
  latencyMs: number;
  message: string;
  /** 推理模型返回的思考文本（provider 捕获，缺省表示本轮没有思考内容）。 */
  reasoning?: string;
  replyText: string;
}

export interface AIFreeformChatSuccessResult extends AIFreeformChatResultBase {
  ok: true;
  error: null;
}

export interface AIFreeformChatFailureResult extends AIFreeformChatResultBase {
  ok: false;
  error: AIFreeformChatError;
}

export type AIFreeformChatResponse =
  | AIFreeformChatSuccessResult
  | AIFreeformChatFailureResult;
export type AIAssistantCoachResultResponse = AIAssistantCoachResponse;

// ── 回看作答通道（2026-11-17 历史材料读取轮 F3）────────────────────────────
// 本地回看命中证据后由模型组织成自然回答；系统提示词钉死「只准引用给定证据」，
// 引用清单仍由渲染层确定性检索生成（防编造依据链不变）。

export interface AIRecallAnswerEvidenceItem {
  /** 证据来源类型（task/journal/note/...，展示与对账用）。 */
  sourceType: string;
  /** 证据标题（引用清单同款 label）。 */
  label: string;
  /** 业务日期（YYYY-MM-DD，可选）。 */
  date?: string;
  /** 摘录（截断由调用方完成）。 */
  excerpt?: string;
  /** 证据摘要行（与摘录二选一或并存）。 */
  summary?: string;
}

export interface AIRecallAnswerInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  enableStreaming?: boolean;
  reasoningEffort?: AIModelReasoningEffort;
  /** 用户回看问题原文。 */
  input: string;
  /** 命中证据清单（确定性检索产出；为空时渲染层不调本通道）。 */
  evidence: AIRecallAnswerEvidenceItem[];
  /** 区间口径标签（如「上周（2026-10-05 至 2026-10-11）」）；全库检索时缺省。 */
  rangeLabel?: string;
  /** 最近会话历史（追问继承用，最多 12 条由主进程裁剪）。 */
  history: AIFreeformChatHistoryEntry[];
}

export type AIRecallAnswerErrorCode = AIAssistantParseErrorCode;

export interface AIRecallAnswerError {
  code: AIRecallAnswerErrorCode;
  statusCode?: number;
  retryable: boolean;
  message: string;
}

export interface AIRecallAnswerResultBase {
  providerPreset: AIProviderPreset;
  providerKind: AIProviderKind;
  normalizedBaseUrl: string;
  normalizedModel: string;
  surface: AIValidationSurface;
  readiness: AIProviderReadiness;
  repliedAt: string;
  latencyMs: number;
  message: string;
  /** 推理模型返回的思考文本（provider 捕获，缺省表示本轮没有思考内容）。 */
  reasoning?: string;
  replyText: string;
}

export interface AIRecallAnswerSuccessResult extends AIRecallAnswerResultBase {
  ok: true;
  error: null;
}

export interface AIRecallAnswerFailureResult extends AIRecallAnswerResultBase {
  ok: false;
  error: AIRecallAnswerError;
}

export type AIRecallAnswerResponse =
  | AIRecallAnswerSuccessResult
  | AIRecallAnswerFailureResult;

export interface AIReflectionCoverage {
  task: number;
  focus: number;
  sleep: number;
  diet: number;
  water: number;
  habit: number;
  journal: number;
}

export interface AIReflectionJournalEntry {
  date: string;
  length: number;
  excerpt?: string;
}

export interface AIReflectionLastWeekAudit {
  total: number;
  confirmedCount: number;
  completedCount: number;
  notDoneItems: string[];
  aiUndoneItems: string[];
}

export interface AIReflectionLastWeek {
  letterId: string;
  actionTitle: string;
  actionStatus: ReflectionLetter['suggestedAction']['status'];
  confirmedTaskId?: string;
  taskStatus: 'completed' | 'open' | 'missing';
  audit: AIReflectionLastWeekAudit;
}

// 反思周数据包的维度域：数据侧排除（评测 F13）按域过滤喂给模型的汇总
export type ReflectionPackDomain =
  | 'task'
  | 'focus'
  | 'sleep'
  | 'diet'
  | 'water'
  | 'habit'
  | 'journal';

export interface WeeklyReflectionPack {
  weekStart: string;
  weekEnd: string;
  coverage: AIReflectionCoverage;
  derivedFrom: string[];
  taskSummary: string;
  focusSummary: string;
  sleepSummary: string;
  dietSummary: string;
  waterSummary: string;
  habitSummary: string;
  journalMeta: {
    count: number;
    entries: AIReflectionJournalEntry[];
  };
  memoryCardTitles: string[];
  lastWeek: AIReflectionLastWeek | null;
  /** 用户本次要求排除的维度：序列化进提示词时以排除标记替代真实数据（F13 数据侧排除） */
  excludedDomains?: ReflectionPackDomain[];
}

export interface WeeklyReflectionPackOptions {
  weekStart: string;
  weekEnd: string;
  includeJournalExcerpts?: boolean;
  excludedDomains?: ReflectionPackDomain[];
}

export interface AIReflectionObservationResult {
  dimension: ReflectionLetterDimension;
  text: string;
  dataStatus: ReflectionDataStatus;
  evidence: string[];
}

export interface AIReflectionLetterResult {
  observations: AIReflectionObservationResult[];
  suggestedAction: {
    title: string;
    note?: string;
  };
  lastWeekReviewComment: string;
  encouragement: string;
}

export interface AIReflectionLetterInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  enableStreaming?: boolean;
  reasoningEffort?: AIModelReasoningEffort;
  currentDate: string;
  timezone: string;
  weekPack: WeeklyReflectionPack;
  /** 用户本次的原始指令（如「只复盘学习，别提吃饭睡觉」），供模型遵守范围限定。 */
  userRequest?: string;
}

export type AIReflectionLetterErrorCode = AIAssistantParseErrorCode;

export interface AIReflectionLetterError {
  code: AIReflectionLetterErrorCode;
  statusCode?: number;
  retryable: boolean;
  message: string;
}

export interface AIReflectionLetterResultBase {
  providerPreset: AIProviderPreset;
  providerKind: AIProviderKind;
  normalizedBaseUrl: string;
  normalizedModel: string;
  surface: AIValidationSurface;
  readiness: AIProviderReadiness;
  generatedAt: string;
  latencyMs: number;
  message: string;
  warnings: string[];
  /** 推理模型返回的思考文本（provider 捕获，缺省表示本轮没有思考内容）。 */
  reasoning?: string;
  letter: AIReflectionLetterResult;
}

export interface AIReflectionLetterSuccessResult extends AIReflectionLetterResultBase {
  ok: true;
  error: null;
}

export interface AIReflectionLetterFailureResult extends AIReflectionLetterResultBase {
  ok: false;
  error: AIReflectionLetterError;
}

export type AIReflectionLetterResponse =
  | AIReflectionLetterSuccessResult
  | AIReflectionLetterFailureResult;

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
  /** 会话级澄清状态留存：capture/动作澄清的 pending→answered 生命周期随会话持久化。 */
  clarifications?: AIClarificationState[];
  /** 会话级候选池恢复快照（S1）：内存态池为准，旧数据缺省视为空、零迁移。 */
  lastPendingCandidates?: AIChatPendingCandidateRef[];
  /** 上一轮命中的路由 id 恢复快照（第 4 批 M5）：内存态归控制器，旧数据缺省视为 null。 */
  lastRouteId?: AIRouteId | null;
  contextClearedAt?: string | null;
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
  argumentSummary?: string;
  resultSummary?: string;
  errorMessage?: string;
  externalDataUsed?: boolean;
}

export type AIChatBlock =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'analysis-summary'; title: string; summary: string }
  | { kind: 'citations'; citations: AIAssistantCitation[] }
  | { kind: 'candidate-set'; payload: AIAssistantParsePayload }
  | { kind: 'action-proposal'; proposalIds: string[] }
  | { kind: 'execution-status'; executionIds: string[] }
  | { kind: 'clarification'; questions: AIAssistantClarificationQuestion[] }
  | { kind: 'tool-call'; toolCalls: AIToolCallTrace[] }
  | { kind: 'reflection-letter'; letterId: string }
  | { kind: 'warning'; warnings: string[] };

import type { AIQuickTaskModeId } from '../shared/ai/quickTaskModes';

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
  /**
   * 流式占位消息的最近过程状态文案（如「正在改用整段重试…」）。
   * 仅流式占位消息携带，正式消息不带（additive 合同，2026-11-15）。
   */
  streamStatus?: string;
  /** 用户发送该轮消息时显式选中的快捷模式标记（纯增量可选字段）。 */
  quickMode?: AIChatMessageQuickMode;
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

/**
 * 思考强度：`default` 跟随服务商默认（不发送参数）；
 * `low/medium/high` 显式映射 OpenAI 兼容参数 `reasoning_effort`（responses 面为 `reasoning.effort`）。
 */
export type AIModelReasoningEffort = 'default' | 'low' | 'medium' | 'high';

/**
 * 回复篇幅与表达风格：
 * - `concise` 简洁（2～4 句直达重点）
 * - `balanced` 中等（1～2 段正文配少量要点）
 * - `detailed` 详尽（默认：分块标题 + 正文分点 + 总结）
 */
export type AIReplyLength = 'concise' | 'balanced' | 'detailed';

export interface AIModelRuntimeSettings {
  mode: AIModelRuntimeMode;
  model: string;
  /** 模型来源：global 表示跟随全局设置，session-override 表示用户在会话内显式下拉切换。 */
  modelSource?: 'global' | 'session-override';
  /** 记录该会话模型所属服务商预设，用于跨服务商切换时自动解除旧模型粘滞。 */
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
