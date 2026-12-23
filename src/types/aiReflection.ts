// src/types/aiReflection.ts
// 每周反思信数据包、生成输入/结果与对账契约类型定义。

import type {
  AIProviderKind,
  AIProviderPreset,
  AIProviderReadiness,
  AIValidationSurface,
} from '../shared/ai/providerTypes';
import type {
  ReflectionDataStatus,
  ReflectionLetter,
  ReflectionLetterDimension,
} from './index';
import type {
  AIAssistantParseErrorCode,
  AIModelReasoningEffort,
} from './aiChat';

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
