export type AIAssistantCandidateKind =
  | 'task'
  | 'taskUpdate'
  | 'projectProgress'
  | 'dailySummary'
  | 'weeklyReview'
  | 'sleep'
  | 'focus'
  | 'diet'
  | 'habitRecord'
  | 'habit'
  | 'water'
  | 'memoryDraft';

export interface AIAssistantCandidateValidationResult {
  ok: boolean;
  reason?: string;
}

const TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null
);

const normalizeText = (value: unknown): string => (
  typeof value === 'string' ? value.trim() : ''
);

const isExplicitTime = (value: unknown): boolean => {
  const trimmed = normalizeText(value);
  if (!trimmed) {
    return false;
  }

  const match = TIME_PATTERN.exec(trimmed);
  if (!match) {
    return false;
  }

  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  const second = match[3] ? Number.parseInt(match[3], 10) : undefined;

  return (
    hour >= 0
    && hour <= 23
    && minute >= 0
    && minute <= 59
    && (second === undefined || (second >= 0 && second <= 59))
  );
};

const parseMinuteOfDay = (value: unknown): number | null => {
  if (!isExplicitTime(value)) {
    return null;
  }

  const trimmed = normalizeText(value);
  const match = TIME_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  return Number.parseInt(match[1], 10) * 60 + Number.parseInt(match[2], 10);
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isPositiveNumber = (value: unknown): value is number =>
  isFiniteNumber(value) && value > 0;

const isNonNegativeNumber = (value: unknown): value is number =>
  isFiniteNumber(value) && value >= 0;

const hasTaskUpdatePatch = (candidate: Record<string, unknown>): boolean => Boolean(
  normalizeText(candidate.title)
  || normalizeText(candidate.description)
  || normalizeText(candidate.planDate)
  || candidate.estimatedMinutes !== undefined
  || normalizeText(candidate.startTime)
  || normalizeText(candidate.endTime)
  || normalizeText(candidate.color)
  || candidate.scene
  || candidate.quadrant
  || candidate.status,
);

const isCompleteFocusTimeRange = (candidate: Record<string, unknown>): boolean => {
  const startMinute = parseMinuteOfDay(candidate.startTime);
  const endMinute = parseMinuteOfDay(candidate.endTime);

  return startMinute !== null && endMinute !== null && startMinute !== endMinute;
};

const PROJECT_PROGRESS_MODES = new Set([
  'delta',
  'absolute',
  'pause',
  'complete',
  'resume',
]);

const hasWaterContent = (candidate: Record<string, unknown>): boolean => {
  if (isPositiveNumber(candidate.goal)) {
    return true;
  }

  const intakes = Array.isArray(candidate.intakes) ? candidate.intakes : [];
  return intakes.some((intake) => isRecord(intake) && isPositiveNumber(intake.amount));
};

const hasHabitFrequency = (candidate: Record<string, unknown>): boolean => {
  if (!isRecord(candidate.frequency)) {
    return false;
  }

  const frequencyType = normalizeText(candidate.frequency.type);
  if (!frequencyType) {
    return false;
  }

  if (frequencyType === 'weekly') {
    return Array.isArray(candidate.frequency.days)
      && candidate.frequency.days.length > 0
      && candidate.frequency.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  }

  if (frequencyType === 'monthly') {
    return Array.isArray(candidate.frequency.days)
      && candidate.frequency.days.length > 0
      && candidate.frequency.days.every((day) => Number.isInteger(day) && day >= 1 && day <= 31);
  }

  if (frequencyType === 'custom') {
    return Number.isInteger(candidate.frequency.interval) && isPositiveNumber(candidate.frequency.interval);
  }

  return frequencyType === 'daily';
};

const validateTaskCandidate = (candidate: unknown): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate) || !normalizeText(candidate.title)) {
    return { ok: false, reason: '缺少任务标题' };
  }

  return { ok: true };
};

const validateTaskUpdateCandidate = (
  candidate: unknown,
): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate)) {
    return { ok: false, reason: '缺少目标任务' };
  }

  if (!normalizeText(candidate.selectedTaskId)) {
    return { ok: false, reason: '缺少目标任务' };
  }

  if (!hasTaskUpdatePatch(candidate)) {
    return { ok: false, reason: '缺少可写入的变更' };
  }

  return { ok: true };
};

const validateProjectProgressCandidate = (
  candidate: unknown,
): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate)) {
    return { ok: false, reason: '缺少目标项目' };
  }

  if (!normalizeText(candidate.selectedTaskId)) {
    return { ok: false, reason: '缺少目标项目' };
  }

  const mode = normalizeText(candidate.mode);
  if (!PROJECT_PROGRESS_MODES.has(mode)) {
    return { ok: false, reason: '缺少有效项目进度类型' };
  }

  if ((mode === 'delta' || mode === 'absolute') && !isFiniteNumber(candidate.value)) {
    return { ok: false, reason: '缺少有效数值' };
  }

  return { ok: true };
};

const validateDailySummaryCandidate = (candidate: unknown): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate)) {
    return { ok: false, reason: '缺少可写入内容' };
  }

  if (normalizeText(candidate.appendText) || typeof candidate.showInLibrary === 'boolean') {
    return { ok: true };
  }

  return { ok: false, reason: '缺少可写入内容' };
};

const validateWeeklyReviewCandidate = (candidate: unknown): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate)) {
    return { ok: false, reason: '缺少可写入内容' };
  }

  if (normalizeText(candidate.contentAppend) || normalizeText(candidate.nextWeekPlanAppend)) {
    return { ok: true };
  }

  return { ok: false, reason: '缺少可写入内容' };
};

const validateSleepCandidate = (candidate: unknown): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate) || !isExplicitTime(candidate.bedtime) || !isExplicitTime(candidate.wakeTime)) {
    return { ok: false, reason: '缺少入睡和起床时间' };
  }

  const bedtimeMinute = parseMinuteOfDay(candidate.bedtime);
  const wakeMinute = parseMinuteOfDay(candidate.wakeTime);
  if (bedtimeMinute === null || wakeMinute === null || bedtimeMinute === wakeMinute) {
    return { ok: false, reason: '入睡和起床时间不能相同' };
  }

  return { ok: true };
};

const validateFocusCandidate = (candidate: unknown): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate)) {
    return { ok: false, reason: '缺少有效时长' };
  }

  const hasStartTime = isExplicitTime(candidate.startTime);
  const hasEndTime = isExplicitTime(candidate.endTime);
  const hasDuration = isPositiveNumber(candidate.duration) && (candidate.duration as number) < 1440;

  if (hasStartTime && hasEndTime) {
    if (!isCompleteFocusTimeRange(candidate)) {
      return { ok: false, reason: '缺少有效时长' };
    }
    if (candidate.duration !== undefined) {
      if (!hasDuration) {
        return { ok: false, reason: '缺少有效时长' };
      }
      const startMinute = parseMinuteOfDay(candidate.startTime)!;
      const endMinute = parseMinuteOfDay(candidate.endTime)!;
      const spanMinutes = endMinute > startMinute ? endMinute - startMinute : endMinute + 1440 - startMinute;
      if ((candidate.duration as number) > spanMinutes) {
        return { ok: false, reason: '专注时长不能超过起止时间跨度' };
      }
    }
    return { ok: true };
  }

  if (!hasStartTime && !hasEndTime) {
    return { ok: false, reason: '缺少开始或结束时间' };
  }

  return hasDuration
    ? { ok: true }
    : { ok: false, reason: '缺少有效时长' };
};

const validateDietCandidate = (candidate: unknown): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate) || !normalizeText(candidate.name)) {
    return { ok: false, reason: '缺少饮食名称' };
  }

  return { ok: true };
};

const validateHabitRecordCandidate = (
  candidate: unknown,
): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate) || !normalizeText(candidate.selectedHabitId)) {
    return { ok: false, reason: '缺少目标习惯' };
  }

  if (!isNonNegativeNumber(candidate.value)) {
    return { ok: false, reason: '缺少明确数值' };
  }

  return { ok: true };
};

const validateHabitCandidate = (candidate: unknown): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate)) {
    return { ok: false, reason: '缺少习惯标题' };
  }

  if (!normalizeText(candidate.title)) {
    return { ok: false, reason: '缺少习惯标题' };
  }

  const type = normalizeText(candidate.type);
  if (!type) {
    return { ok: false, reason: '缺少习惯类型' };
  }

  if (!isPositiveNumber(candidate.goal)) {
    return { ok: false, reason: '缺少有效目标' };
  }

  if (!normalizeText(candidate.unit)) {
    return { ok: false, reason: '缺少习惯单位' };
  }

  if (!hasHabitFrequency(candidate)) {
    return { ok: false, reason: '缺少重复频率' };
  }

  if (candidate.initialRecord !== null && candidate.initialRecord !== undefined) {
    if (!isRecord(candidate.initialRecord) || !isNonNegativeNumber(candidate.initialRecord.value)) {
      return { ok: false, reason: '缺少首条打卡值' };
    }
  }

  return { ok: true };
};

const validateWaterCandidate = (candidate: unknown): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate) || !hasWaterContent(candidate)) {
    return { ok: false, reason: '缺少可写入的饮水量' };
  }

  return { ok: true };
};

const validateMemoryDraftCandidate = (
  candidate: unknown,
): AIAssistantCandidateValidationResult => {
  if (!isRecord(candidate)) {
    return { ok: false, reason: '缺少记忆标题' };
  }

  if (!normalizeText(candidate.title)) {
    return { ok: false, reason: '缺少记忆标题' };
  }

  if (!normalizeText(candidate.summary)) {
    return { ok: false, reason: '缺少记忆说明' };
  }

  return { ok: true };
};

export const validateAIAssistantCandidateForConfirm = (
  kind: AIAssistantCandidateKind,
  candidate: unknown,
): AIAssistantCandidateValidationResult => {
  switch (kind) {
    case 'task':
      return validateTaskCandidate(candidate);
    case 'taskUpdate':
      return validateTaskUpdateCandidate(candidate);
    case 'projectProgress':
      return validateProjectProgressCandidate(candidate);
    case 'dailySummary':
      return validateDailySummaryCandidate(candidate);
    case 'weeklyReview':
      return validateWeeklyReviewCandidate(candidate);
    case 'sleep':
      return validateSleepCandidate(candidate);
    case 'focus':
      return validateFocusCandidate(candidate);
    case 'diet':
      return validateDietCandidate(candidate);
    case 'habitRecord':
      return validateHabitRecordCandidate(candidate);
    case 'habit':
      return validateHabitCandidate(candidate);
    case 'water':
      return validateWaterCandidate(candidate);
    case 'memoryDraft':
      return validateMemoryDraftCandidate(candidate);
    default:
      return { ok: true };
  }
};
