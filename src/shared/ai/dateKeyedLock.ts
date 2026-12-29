/**
 * 审批恢复与前端审批卡共享的日期主键锁唯一真源。
 * 后端 `checkpointState.ts` 与前端 `AgentPendingApprovalCard.tsx` 共同引用，防止两份手写清单漂移。
 */

export const DATE_KEYED_ENTITY_COLLECTIONS: ReadonlySet<string> = new Set([
  'journals',
  'waterRecords',
  'sleepRecords',
  'weeklyReviews',
  'habitRecords',
]);

export const DATE_KEYED_TOOL_PREFIXES: readonly string[] = [
  'journal.',
  'sleep.',
  'water.',
  'weeklyReview.',
  'reflectionLetter.',
];

export const DATE_KEYED_EXACT_TOOLS: ReadonlySet<string> = new Set([
  'course.setException',
  'taskOccurrence.upsert',
  'habitRecord.soft_delete',
  'habit.checkIn',
]);

export const DATE_KEYED_ARG_KEYS: ReadonlySet<string> = new Set([
  'date',
  'weekStart',
  'weekStartDate',
  'startDate',
  'weekEnd',
  'weekEndDate',
  'endDate',
]);

/** 课表例外（`course.setException`）用于定位原课槽位的身份键；`newDate`/`newStartTime`/`newEndTime`/`newLocation` 允许用户调整。 */
export const COURSE_EXCEPTION_IDENTITY_ARG_KEYS: ReadonlySet<string> = new Set([
  'date',
  'originalDate',
  'originalStartTime',
  'courseName',
]);

/** 周期任务单日实例（`taskOccurrence.upsert`）用于定位目标日期的额外键。 */
export const TASK_OCCURRENCE_IDENTITY_ARG_KEYS: ReadonlySet<string> = new Set([
  'date',
  'occurrenceDate',
]);

/** 跨工具额外受保护的身份定位键（补充供后端换靶校验复用，支持 AI-054）。 */
export const EXTRA_PROTECTED_IDENTITY_ARG_KEYS: ReadonlySet<string> = new Set([
  'favoriteId',
  'courseName',
  'originalDate',
  'occurrenceDate',
]);

export const isDateKeyedToolOrCollection = (
  toolName: string,
  expectedVersions?: ReadonlyArray<{ collection: string }>,
): boolean =>
  DATE_KEYED_TOOL_PREFIXES.some((prefix) => toolName.startsWith(prefix))
  || DATE_KEYED_EXACT_TOOLS.has(toolName)
  || (Array.isArray(expectedVersions)
    && expectedVersions.some((item) => DATE_KEYED_ENTITY_COLLECTIONS.has(item.collection)));

export const isDateKeyedArgLocked = (
  toolName: string,
  argKey: string,
  expectedVersions?: ReadonlyArray<{ collection: string }>,
): boolean => {
  if (toolName === 'course.setException' && COURSE_EXCEPTION_IDENTITY_ARG_KEYS.has(argKey)) {
    return true;
  }
  if (toolName === 'taskOccurrence.upsert' && TASK_OCCURRENCE_IDENTITY_ARG_KEYS.has(argKey)) {
    return true;
  }
  if (!DATE_KEYED_ARG_KEYS.has(argKey)) {
    return false;
  }
  return isDateKeyedToolOrCollection(toolName, expectedVersions);
};
