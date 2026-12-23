import type {
  AIAssistantParsePayload,
  AIMemoryEvidenceSourceType,
  AIModelRuntimeMode,
} from '../../types/ai';

/** 证据来源类型的单一中文标签真源（工作台依据页签 / 本地检索 / 助手页面共用）。 */
export const EVIDENCE_SOURCE_TYPE_LABELS: Record<AIMemoryEvidenceSourceType, string> = {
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
  note: '笔记',
  systemSummary: '系统摘要',
  web: '网页来源',
};

/** 流内卡片与信息条共用的纯函数（不放组件文件，满足 react-refresh 约束）。 */

export const MODEL_MODE_LABELS: Record<AIModelRuntimeMode, string> = {
  fast: '快速',
  standard: '标准',
  deep: '深度',
  custom: '自定义',
};

export const getModelModeLabel = (mode: AIModelRuntimeMode): string =>
  MODEL_MODE_LABELS[mode];

export interface CandidateSummaryRow {
  key: string;
  groupLabel: string;
  summary: string;
}

const MEAL_LABELS: Record<string, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐',
};

export const buildCandidateSummaryRows = (
  payload: AIAssistantParsePayload,
): CandidateSummaryRow[] => {
  const rows: CandidateSummaryRow[] = [];

  payload.tasks.forEach((task, index) => {
    rows.push({
      key: `task-${index}`,
      groupLabel: '任务',
      summary: `${task.title}${task.planDate ? ` · ${task.planDate}` : ''}`,
    });
  });
  payload.taskUpdates.forEach((update, index) => {
    rows.push({
      key: `task-update-${index}`,
      groupLabel: '任务更新',
      summary: update.title || '任务调整',
    });
  });
  payload.dietCandidates.forEach((diet, index) => {
    rows.push({
      key: `diet-${index}`,
      groupLabel: '饮食',
      summary: `${diet.name}${diet.mealType ? ` · ${MEAL_LABELS[diet.mealType] ?? diet.mealType}` : ''}`,
    });
  });
  payload.focusCandidates.forEach((focus, index) => {
    rows.push({
      key: `focus-${index}`,
      groupLabel: '专注',
      summary: focus.content || focus.taskTargetHint || focus.habitTargetHint || `专注记录 ${index + 1}`,
    });
  });
  payload.habitCandidates.forEach((habit, index) => {
    rows.push({
      key: `habit-${index}`,
      groupLabel: '习惯',
      summary: habit.title || `习惯 ${index + 1}`,
    });
  });
  payload.habitRecordCandidates.forEach((record, index) => {
    rows.push({
      key: `habit-record-${index}`,
      groupLabel: '习惯打卡',
      summary: record.habitTargetHint,
    });
  });
  if (payload.sleepCandidate) {
    rows.push({
      key: 'sleep',
      groupLabel: '睡眠',
      summary: '睡眠记录',
    });
  }
  if (payload.waterCandidate) {
    rows.push({
      key: 'water',
      groupLabel: '饮水',
      summary: '饮水记录',
    });
  }
  if (payload.dailySummaryDraft) {
    rows.push({
      key: 'daily-summary',
      groupLabel: '每日总结',
      summary: '补充今日记录',
    });
  }
  if (payload.weeklyReviewDraft) {
    rows.push({
      key: 'weekly-review',
      groupLabel: '周回顾',
      summary: '周回顾草稿',
    });
  }
  (payload.projectProgressCandidates ?? []).forEach((progress, index) => {
    rows.push({
      key: `progress-${index}`,
      groupLabel: '项目进度',
      summary: progress.targetHint || `项目进度 ${index + 1}`,
    });
  });
  (payload.memoryDrafts ?? []).forEach((memory, index) => {
    rows.push({
      key: `memory-${index}`,
      groupLabel: '记忆草稿',
      summary: memory.title || `记忆 ${index + 1}`,
    });
  });

  return rows;
};

/**
 * 是否包含需要逐条确认的中高风险候选（任务更新 = 改现有数据；睡眠 = 覆写类）。
 * 含中高风险时组级「确认全部」退化为「去确认」，批量只对低风险新建类开放。
 */
export const hasMidHighRiskCandidates = (payload: AIAssistantParsePayload): boolean =>
  payload.taskUpdates.length > 0 || Boolean(payload.sleepCandidate);
