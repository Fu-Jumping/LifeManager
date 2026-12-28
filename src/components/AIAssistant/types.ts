import { aiClientService } from '../../services/aiClient';
import type { AIChatMessage, AIChatMessageQuickMode, AIChatSession } from '../../types/ai';
import type { AIChatStreamEvent } from '../../types/aiStream';

export type AIInspectorTab = 'candidates' | 'actions' | 'evidence' | 'history';

export interface AIInspectorSelection {
  tab: AIInspectorTab;
  /** 候选快照定位键：承载消息 id（历史字段名沿用，避免破坏草稿 / 持久化合同）。 */
  blockId?: string;
  candidatePath?: string;
  proposalId?: string;
  executionId?: string;
  citationId?: string;
}

export interface AIClarificationAnswerInput {
  questionId: string;
  stateId?: string;
  optionId?: string;
  optionIds?: string[];
  text?: string;
}

/**
 * 渲染收敛测试观察计数器（流式#1/#2/#6 验收线）。
 * 独立存放于轻量共享模块，避免新代码耦合已废弃的 useAIChatController Hook（AI-170）。
 */
export const aiAssistantRenderCounters = {
  chatMessageItem: 0,
  inspectorPanel: 0,
  composerBar: 0,
};

/** 优先直接调用 window.electronAPI.aiCancelRun，缺失时回退 aiClientService.cancelRun。 */
export const invokeCancelRun = (runId: string): Promise<boolean> => {
  const normalized = runId.trim();
  if (!normalized) {
    return Promise.resolve(false);
  }
  if (typeof window !== 'undefined' && typeof window.electronAPI?.aiCancelRun === 'function') {
    return window.electronAPI.aiCancelRun(normalized).catch(() => false);
  }
  return aiClientService.cancelRun(normalized);
};

/** 回合句柄：控制器为每次请求生成唯一 runId、预指定 assistantMessageId 与取消探测；流式开启时附带 onDelta。 */
export interface AIChatTurnStreamHandle {
  runId: string;
  assistantMessageId: string;
  isCancelled: () => boolean;
  onDelta?: (event: AIChatStreamEvent) => void;
}

export interface AIChatCancelledTurnPayload {
  runId: string;
  userMessage: AIChatMessage;
  assistantMessage: AIChatMessage;
  session: AIChatSession | null;
}

/** 单轮发送附加选项：显式快捷模式标记及是否包含用户补充内容。 */
export interface AIChatSendMessageOptions {
  quickMode?: AIChatMessageQuickMode | null;
  hasUserSupplement?: boolean;
}

export type AssistantTaskCandidate = {
  title: string;
  description?: string;
  planDate?: string;
  estimatedMinutes?: number;
  scene?: 'study' | 'life' | 'habit';
  isDailyPlan?: boolean;
};

export type AssistantDraftBlock = {
  appendText: string;
};

export type AssistantWeeklyReviewDraft = {
  contentAppend?: string;
  nextWeekPlanAppend?: string;
};

export type AssistantSleepCandidate = {
  date?: string;
  bedtime?: string;
  wakeTime?: string;
  note?: string;
};

export type AssistantDietCandidate = {
  date?: string;
  time?: string;
  mealType?: string;
  name: string;
  icons?: string[];
};

export type AssistantWaterCandidate = {
  date?: string;
  goal?: number;
  intakes: Array<{
    amount: number;
    time?: string;
  }>;
};

export type AssistantParseResultViewModel = {
  clarifications: string[];
  tasks: AssistantTaskCandidate[];
  dailySummaryDraft: AssistantDraftBlock | null;
  weeklyReviewDraft: AssistantWeeklyReviewDraft | null;
  sleepCandidate: AssistantSleepCandidate | null;
  dietCandidates: AssistantDietCandidate[];
  waterCandidate: AssistantWaterCandidate | null;
  unclassifiedText: string;
};

export type AssistantProviderStatus = {
  providerLabel: string;
  providerPreset: string;
  baseUrl?: string;
  model?: string;
  hasApiKey: boolean;
  isConfigured: boolean;
  lastValidatedAt?: string | null;
};
