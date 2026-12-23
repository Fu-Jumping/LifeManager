// src/types/aiEntry.ts
// AI 助手入口来源、启动上下文与容器形态类型定义。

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
