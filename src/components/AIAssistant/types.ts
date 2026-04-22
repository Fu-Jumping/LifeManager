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
  itemsText: string;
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
  tomorrowPlanDraft: AssistantDraftBlock | null;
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
