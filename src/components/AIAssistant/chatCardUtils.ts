import type {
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
