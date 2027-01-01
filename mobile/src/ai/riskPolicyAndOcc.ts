import type {
  AgentExpectedVersion,
  AgentPendingActionDraft,
  AgentToolRiskTier,
  DailyJournal,
  DailyWater,
  DBData,
  HabitRecord,
  ReflectionLetter,
  SleepRecord,
  WeeklyReview,
} from '@/shared/desktopCore';
import { sha256Hex } from '@/storage/cryptoHash';
import { containsSensitiveCredential } from './memoryEngine';

export type EditableFieldKey =
  | 'title'
  | 'name'
  | 'planDate'
  | 'startDate'
  | 'endDate'
  | 'dueDate'
  | 'targetDate'
  | 'weekStart'
  | 'weekStartDate'
  | 'weekEnd'
  | 'weekEndDate'
  | 'date'
  | 'startTime'
  | 'endTime'
  | 'bedTime'
  | 'wakeTime'
  | 'time'
  | 'estimatedTime'
  | 'estimatedMinutes'
  | 'duration'
  | 'amount'
  | 'calories'
  | 'cost'
  | 'description'
  | 'note'
  | 'memo'
  | 'content';

export interface EditableFieldSchemaEntry {
  field: EditableFieldKey;
  label: string;
  control: 'text' | 'number' | 'textarea';
  placeholder?: string;
}

export interface EditableFieldSpec extends EditableFieldSchemaEntry {
  initialValue: string;
  initialIsNull: boolean;
  allowNull: boolean;
  valueType: 'string' | 'number';
  nestedInChanges: boolean;
  readOnly: boolean;
}

/** 允许显式传 null 清空原值的工具字段清单（对齐桌面端 AgentPendingApprovalCard）。 */
export const NULLABLE_FIELDS_BY_TOOL: Readonly<Record<string, ReadonlySet<EditableFieldKey>>> = {
  'diet.update': new Set<EditableFieldKey>(['calories', 'cost']),
  'focusLog.replace': new Set<EditableFieldKey>(['content']),
};

/** 精确对齐桌面端 AgentPendingApprovalCard 的 27 个可编辑审批字段定义。 */
export const EDITABLE_FIELD_SCHEMA: readonly EditableFieldSchemaEntry[] = [
  { field: 'title', label: '标题', control: 'text' },
  { field: 'name', label: '名称', control: 'text' },
  { field: 'planDate', label: '计划日期', control: 'text', placeholder: '日期，如 2027-01-01' },
  { field: 'startDate', label: '开始日期', control: 'text', placeholder: '日期，如 2027-01-01' },
  { field: 'endDate', label: '结束日期', control: 'text', placeholder: '日期，如 2027-01-08' },
  { field: 'dueDate', label: '截止日期', control: 'text', placeholder: '日期，如 2027-01-01' },
  { field: 'targetDate', label: '目标日期', control: 'text', placeholder: '日期，如 2027-01-01' },
  { field: 'weekStart', label: '周起始日期', control: 'text', placeholder: '日期，如 2027-01-01' },
  { field: 'weekStartDate', label: '周开始日期', control: 'text', placeholder: '日期，如 2027-01-01' },
  { field: 'weekEnd', label: '周结束日期', control: 'text', placeholder: '日期，如 2027-01-07' },
  { field: 'weekEndDate', label: '周截止日期', control: 'text', placeholder: '日期，如 2027-01-07' },
  { field: 'date', label: '日期', control: 'text', placeholder: '日期，如 2027-01-01' },
  { field: 'startTime', label: '开始时间', control: 'text', placeholder: '时间，如 09:00' },
  { field: 'endTime', label: '结束时间', control: 'text', placeholder: '时间，如 10:30' },
  { field: 'bedTime', label: '入睡时间', control: 'text', placeholder: '时间，如 23:30' },
  { field: 'wakeTime', label: '起床时间', control: 'text', placeholder: '时间，如 07:30' },
  { field: 'time', label: '时间', control: 'text', placeholder: '时间，如 12:30' },
  { field: 'estimatedTime', label: '预计时长（分钟）', control: 'number', placeholder: '例如 45' },
  { field: 'estimatedMinutes', label: '预计时长（分钟）', control: 'number', placeholder: '例如 45' },
  { field: 'duration', label: '时长（分钟）', control: 'number', placeholder: '例如 30' },
  { field: 'amount', label: '数量 / 毫升', control: 'number', placeholder: '例如 300' },
  { field: 'calories', label: '热量（千卡）', control: 'number', placeholder: '例如 450（整数）' },
  { field: 'cost', label: '花费（元）', control: 'number', placeholder: '例如 25' },
  { field: 'description', label: '说明', control: 'textarea' },
  { field: 'note', label: '备注', control: 'textarea' },
  { field: 'memo', label: '备注', control: 'textarea' },
  { field: 'content', label: '内容', control: 'textarea' },
];

const SCHEMA_BY_FIELD = new Map<EditableFieldKey, EditableFieldSchemaEntry>(
  EDITABLE_FIELD_SCHEMA.map((entry) => [entry.field, entry]),
);

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFieldNullableForTool = (toolName: string, field: EditableFieldKey): boolean =>
  Boolean(NULLABLE_FIELDS_BY_TOOL[toolName]?.has(field));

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

export const COURSE_EXCEPTION_IDENTITY_ARG_KEYS: ReadonlySet<string> = new Set([
  'date',
  'originalDate',
  'originalStartTime',
  'courseName',
]);

export const TASK_OCCURRENCE_IDENTITY_ARG_KEYS: ReadonlySet<string> = new Set([
  'date',
  'occurrenceDate',
]);

export const EXTRA_PROTECTED_IDENTITY_ARG_KEYS: ReadonlySet<string> = new Set([
  'favoriteId',
  'courseName',
  'originalDate',
  'occurrenceDate',
]);

const PROTECTED_IDENTITY_ARG_KEYS: ReadonlySet<string> = new Set([
  'taskId',
  'recordId',
  'habitId',
  'courseId',
  'exceptionId',
  'semesterId',
  'countdownId',
  'letterId',
  'memoryId',
  'logId',
  'reviewId',
  'dirPath',
  'relativePath',
  'sourcePath',
  'targetPath',
  'intakeId',
  'trashId',
  'favoriteId',
  'fieldKey',
  'id',
  'taskIds',
  'ids',
  ...EXTRA_PROTECTED_IDENTITY_ARG_KEYS,
]);

const NESTED_BATCH_ARRAY_KEYS: ReadonlySet<string> = new Set([
  'items',
  'records',
  'tasks',
  'updates',
  'reschedules',
]);

const NESTED_IDENTITY_KEYS: readonly string[] = [
  'taskId',
  'recordId',
  'favoriteId',
  'habitId',
  'courseId',
  'exceptionId',
  'semesterId',
  'countdownId',
  'letterId',
  'memoryId',
  'logId',
  'reviewId',
  'dirPath',
  'relativePath',
  'sourcePath',
  'targetPath',
  'intakeId',
  'trashId',
  'id',
  'date',
  'originalDate',
  'occurrenceDate',
];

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

const isPlainJsonSerializable = (
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): boolean => {
  if (depth > 16) return false;
  if (
    value === null
    || value === undefined
    || typeof value === 'string'
    || typeof value === 'boolean'
  ) {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value !== 'object') {
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.every((item) => isPlainJsonSerializable(item, seen, depth + 1));
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return false;
    }
    return Object.values(value as Record<string, unknown>).every((entry) =>
      isPlainJsonSerializable(entry, seen, depth + 1),
    );
  } finally {
    seen.delete(value);
  }
};

const extractNestedItemIdentityKeys = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return String(item ?? '');
    }
    const rec = item as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of NESTED_IDENTITY_KEYS) {
      if (rec[key] !== undefined && rec[key] !== null) {
        parts.push(`${key}=${String(rec[key])}`);
      }
    }
    return parts.join('|');
  });
};

/**
 * 校验用户审批改参是否篡改了目标身份键、数组靶标或日期主键锁字段（对齐桌面端 checkpointState.ts）。
 */
export const hasForbiddenIdentityArgModification = (
  draft: AgentPendingActionDraft,
  modifiedArgs: Record<string, unknown> | undefined,
): boolean => {
  if (modifiedArgs === undefined) {
    return false;
  }
  if (!isPlainRecord(modifiedArgs) || !isPlainJsonSerializable(modifiedArgs)) {
    return true;
  }
  if (draft.toolName === 'summary.export_image' && Object.keys(modifiedArgs).length > 0) {
    return true;
  }
  const orig = isPlainRecord(draft.args) ? draft.args : {};

  const checkMap = (
    baseMap: Record<string, unknown>,
    patchMap: Record<string, unknown>,
    allowNestedChanges: boolean,
  ): boolean => {
    for (const [key, nextVal] of Object.entries(patchMap)) {
      if (allowNestedChanges && key === 'changes') {
        if (isPlainRecord(baseMap.changes) && !isPlainRecord(nextVal)) {
          return true;
        }
        if (isPlainRecord(nextVal)) {
          const origChanges = isPlainRecord(baseMap.changes) ? baseMap.changes : {};
          if (checkMap(origChanges, nextVal, false)) {
            return true;
          }
          continue;
        }
      }
      const isDateIdentity =
        isDateKeyedArgLocked(draft.toolName, key, draft.expectedVersions)
        || (
          (draft.toolName === 'habitRecord.soft_delete' || draft.toolName === 'habit.checkIn')
          && key === 'date'
        );
      if (PROTECTED_IDENTITY_ARG_KEYS.has(key) || isDateIdentity) {
        if (
          JSON.stringify(canonicalizeJsonValue(baseMap[key]))
          !== JSON.stringify(canonicalizeJsonValue(nextVal))
        ) {
          return true;
        }
        continue;
      }
      if (NESTED_BATCH_ARRAY_KEYS.has(key) && Array.isArray(baseMap[key])) {
        if (!Array.isArray(nextVal)) {
          return true;
        }
        if (
          JSON.stringify(extractNestedItemIdentityKeys(baseMap[key]))
          !== JSON.stringify(extractNestedItemIdentityKeys(nextVal))
        ) {
          return true;
        }
      }
    }
    return false;
  };

  try {
    return checkMap(orig, modifiedArgs, true);
  } catch {
    return true;
  }
};

const readEditableFieldValue = (
  toolName: string,
  record: Record<string, unknown>,
  entry: EditableFieldSchemaEntry,
): {
  initialValue: string;
  initialIsNull: boolean;
  allowNull: boolean;
  valueType: 'string' | 'number';
} | null => {
  const raw = record[entry.field];
  const allowNull = isFieldNullableForTool(toolName, entry.field);
  if (entry.control === 'number') {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return { initialValue: String(raw), initialIsNull: false, allowNull, valueType: 'number' };
    }
    if (typeof raw === 'string') {
      return { initialValue: raw, initialIsNull: false, allowNull, valueType: 'number' };
    }
    if (raw === null && allowNull) {
      return { initialValue: '', initialIsNull: true, allowNull: true, valueType: 'number' };
    }
    return null;
  }
  if (typeof raw === 'string') {
    return { initialValue: raw, initialIsNull: false, allowNull, valueType: 'string' };
  }
  if (raw === null && allowNull) {
    return { initialValue: '', initialIsNull: true, allowNull: true, valueType: 'string' };
  }
  return null;
};

/**
 * 提取某条待审批工具草稿中匹配 27 字段 schema 的可编辑字段列表。
 * `summary.export_image` 按安全规范固定返回空数组。
 */
export const extractEditableFields = (
  toolName: string,
  args: Record<string, unknown>,
  expectedVersions?: ReadonlyArray<{ collection: string }>,
): EditableFieldSpec[] => {
  if (toolName === 'summary.export_image') {
    return [];
  }
  const fields: EditableFieldSpec[] = [];
  const nestedChanges = isPlainRecord(args.changes) ? args.changes : null;

  for (const entry of EDITABLE_FIELD_SCHEMA) {
    const readOnly = isDateKeyedArgLocked(toolName, entry.field, expectedVersions);
    const topMatch = readEditableFieldValue(toolName, args, entry);
    if (topMatch) {
      fields.push({
        ...entry,
        ...topMatch,
        nestedInChanges: false,
        readOnly,
      });
      continue;
    }
    if (nestedChanges) {
      const nestedMatch = readEditableFieldValue(toolName, nestedChanges, entry);
      if (nestedMatch) {
        fields.push({
          ...entry,
          ...nestedMatch,
          nestedInChanges: true,
          readOnly,
        });
      }
    }
  }

  return fields;
};

const deepCloneRecord = (value: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

/**
 * 将用户在审批卡中修改后的字段映射回写到工具参数副本（同时支持顶层与 `args.changes` 嵌套字段）。
 */
export const applyModifiedArgs = (
  args: Record<string, unknown>,
  editedMap: Record<string, unknown>,
  toolName?: string,
): Record<string, unknown> => {
  const next = deepCloneRecord(args);
  if (toolName === 'summary.export_image') {
    return next;
  }

  const applyEntry = (target: Record<string, unknown>, rawKey: string, rawVal: unknown): void => {
    const fieldKey = rawKey as EditableFieldKey;
    const schema = SCHEMA_BY_FIELD.get(fieldKey);
    if (!schema) {
      return;
    }
    const nullable = toolName ? isFieldNullableForTool(toolName, fieldKey) : false;

    if (rawVal === null || rawVal === '') {
      if (rawVal === null && nullable) {
        target[rawKey] = null;
        return;
      }
      if (rawVal === '' && schema.control === 'number' && nullable) {
        target[rawKey] = null;
        return;
      }
      if (rawVal === '' && nullable && schema.control === 'textarea') {
        target[rawKey] = null;
        return;
      }
      return;
    }

    if (schema.control === 'number') {
      if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
        target[rawKey] = rawVal;
      } else if (typeof rawVal === 'string') {
        const trimmed = rawVal.trim();
        if (trimmed.length > 0) {
          const parsed = Number(trimmed);
          if (Number.isFinite(parsed)) {
            target[rawKey] = parsed;
          }
        }
      }
      return;
    }

    if (typeof rawVal === 'string' || typeof rawVal === 'number' || typeof rawVal === 'boolean') {
      target[rawKey] = rawVal;
    }
  };

  for (const [rawKey, rawVal] of Object.entries(editedMap)) {
    if (rawKey === 'changes' && isPlainRecord(rawVal)) {
      const validSubEntries = Object.entries(rawVal).filter(([subKey]) =>
        SCHEMA_BY_FIELD.has(subKey as EditableFieldKey),
      );
      if (validSubEntries.length === 0) {
        continue;
      }
      const target = isPlainRecord(next.changes) ? next.changes : next;
      for (const [subKey, subVal] of validSubEntries) {
        applyEntry(target, subKey, subVal);
      }
      continue;
    }
    if (!SCHEMA_BY_FIELD.has(rawKey as EditableFieldKey)) {
      continue;
    }
    const nestedChanges = isPlainRecord(next.changes) ? next.changes : null;
    const hasTop = Object.prototype.hasOwnProperty.call(next, rawKey);
    const target = !hasTop && nestedChanges ? nestedChanges : next;
    applyEntry(target, rawKey, rawVal);
  }

  return next;
};

/* ---------- Risk Policy (Tier Read / A / B / C) ---------- */

export interface ClassifyWriteRiskInput {
  toolName: string;
  args?: Record<string, unknown>;
  isProactiveSuggestion?: boolean;
  targetCount?: number;
  overwritesExisting?: boolean;
  allowWellnessWrites?: boolean;
  autoLowRiskWrites?: boolean;
}

export const LOCAL_RECORDS_READ_TOOLS = new Set<string>([
  'records.query',
  'records.search_fulltext',
  'journal.read_range',
  'context.get_daily_snapshot',
  'reflectionLetters.list',
  'dietFavorites.list',
  'focus.get_live_snapshot',
  'taskOccurrences.list',
  'chat.search_history',
  'patterns.correlate',
  'planning.get_energy_budget',
  'notes.list_tree',
  'notes.search',
  'notes.read',
  'notes.meta_get',
  'summary.get_export_payload',
  'summary.export_image',
]);

export const WELLNESS_WRITE_TOOL_PREFIXES = [
  'sleep.',
  'diet.',
  'dietFavorite.',
  'water.',
] as const;

export const READ_ONLY_EXACT_TOOLS = new Set<string>([
  'chat.search_history',
  'context.get_daily_snapshot',
  'dietFavorites.list',
  'focus.get_live_snapshot',
  'journal.read_range',
  'memory.audit_list',
  'memory.list_commitments',
  'memory.search',
  'notes.list_tree',
  'notes.meta_get',
  'notes.read',
  'notes.search',
  'patterns.correlate',
  'planning.get_energy_budget',
  'profile.get',
  'records.query',
  'records.search_fulltext',
  'reflectionLetters.list',
  'settings.get_public',
  'skills.load',
  'skills.read_reference',
  'summary.get_export_payload',
  'taskOccurrences.list',
  'tools.load_extra',
  'web.search',
]);

const TIER_C_EXACT_TOOLS = new Set<string>([
  'system.clear_all',
  'db.clear_all',
  'settings.api_key',
  'settings.privacy',
  'records.hard_delete',
  'tasks.hard_delete',
]);

const TIER_C_TOKEN_PATTERN =
  /(?:^|[._-])(hard_?delete|permanently_?delete|clear_?all|api_?key|privacy|secrets?)(?:$|[._-])/i;

const TIER_B_EXACT_TOOLS = new Set<string>([
  'journal.replaceDay',
  'weeklyReview.replace',
  'weeklyReview.softDelete',
  'semester.upsert',
  'tasks.batch_reschedule',
  'tasks.batch_update',
  'course.setException',
]);

const NOTES_READ_ONLY_TOOLS = new Set<string>([
  'notes.list_tree',
  'notes.search',
  'notes.read',
  'notes.meta_get',
]);

const TIER_A_EXACT_TOOLS = new Set<string>([
  'task.create',
  'task.markStatus',
  'task.updateFields',
  'task.restore',
  'taskOccurrence.upsert',
  'taskProgress.set_status',
  'diet.create',
  'diet.update',
  'dietFavorite.upsert',
  'water.setAmount',
  'water.set_goal',
  'water.restore_intake',
  'focusLog.create',
  'focusLog.restore',
  'habit.checkIn',
  'habit.create',
  'habit.update',
  'countdown.upsert',
  'progress.log',
  'journal.appendDailySummary',
  'journal.update_meta',
  'weeklyReview.append',
  'reflectionLetter.generate_or_save',
  'reflectionLetter.act',
  'course.upsert',
  'sleep.upsert',
  'sleep.batch_upsert',
  'settings.update_public',
  'summary.export_image',
  'memory.save_fact',
  'memory.save_commitment',
  'memory.consolidate',
  'profile.propose_update',
  'focus.start',
  'focus.pause',
  'focus.resume',
  'focus.stop',
  'focus.set_idle_preview',
  'focus.floating_control',
]);

const TASK_HIGH_IMPACT_FIELDS = [
  'title',
  'planDate',
  'startDate',
  'endDate',
  'dateMode',
  'recurringRule',
  'progressConfig',
  'projectKind',
] as const;

export const SENSITIVE_SETTINGS_KEYS = new Set<string>([
  'apiKey',
  'searchApiKey',
  'notesRootPath',
  'notesCustomPath',
  'exportPath',
  'avatar',
  'baseUrl',
  'providerPreset',
  'model',
  'lastValidatedAt',
  'lastValidation',
  'webSearch',
  'tavilyApiKey',
  'bochaApiKey',
  'api_key',
  'accessToken',
  'refreshToken',
  'secret',
  'password',
]);

const hasExplicitTierCFlagDeepInternal = (
  value: unknown,
  depth: number,
  visited: WeakSet<object>,
  maxDepth: number,
): boolean => {
  if (depth > maxDepth || !value || typeof value !== 'object') {
    return false;
  }
  if (visited.has(value)) {
    return false;
  }
  visited.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => hasExplicitTierCFlagDeepInternal(item, depth + 1, visited, maxDepth));
  }
  if (!isPlainRecord(value)) {
    return false;
  }
  if (value.hardDelete === true || value.clearAll === true || value.modifySecrets === true) {
    return true;
  }
  return Object.values(value).some((nested) =>
    hasExplicitTierCFlagDeepInternal(nested, depth + 1, visited, maxDepth),
  );
};

export const hasExplicitTierCFlagDeep = (args: unknown, maxDepth = 12): boolean =>
  hasExplicitTierCFlagDeepInternal(args, 0, new WeakSet<object>(), maxDepth);

export const findSensitiveSettingsField = (
  value: unknown,
  pathPrefix = '',
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): string | null => {
  if (depth > 12) return null;
  if (Array.isArray(value)) {
    if (seen.has(value)) return null;
    seen.add(value);
    for (let i = 0; i < value.length; i += 1) {
      const hit = findSensitiveSettingsField(value[i], `${pathPrefix}[${i}]`, seen, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (!isPlainRecord(value)) {
    if (typeof value === 'string' && containsSensitiveCredential(value).matched) {
      return pathPrefix || 'value';
    }
    return null;
  }
  if (seen.has(value)) return null;
  seen.add(value);
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_SETTINGS_KEYS.has(k)) {
      return pathPrefix ? `${pathPrefix}.${k}` : k;
    }
    const nested = findSensitiveSettingsField(v, pathPrefix ? `${pathPrefix}.${k}` : k, seen, depth + 1);
    if (nested) return nested;
  }
  return null;
};

export const isWellnessWriteTool = (toolName: string): boolean => {
  const normalized = toolName.trim();
  return WELLNESS_WRITE_TOOL_PREFIXES.some((prefix) => normalized.startsWith(prefix));
};

export const isNotesWriteTool = (toolName: string): boolean => {
  const normalized = toolName.trim();
  return normalized.startsWith('notes.') && !NOTES_READ_ONLY_TOOLS.has(normalized);
};

const isTierBToolName = (toolName: string): boolean =>
  TIER_B_EXACT_TOOLS.has(toolName)
  || toolName.endsWith('.softDelete')
  || toolName.endsWith('.soft_delete')
  || toolName.endsWith('.softDeleteIntake')
  || toolName.endsWith('.delete')
  || toolName.endsWith('.archive')
  || (toolName.startsWith('notes.') && !NOTES_READ_ONLY_TOOLS.has(toolName));

const hasHighImpactTaskFieldChange = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) return false;
  const changes = isPlainRecord(args.changes) ? args.changes : args;
  return TASK_HIGH_IMPACT_FIELDS.some(
    (field) => Object.prototype.hasOwnProperty.call(changes, field) && changes[field] !== undefined,
  );
};

const hasOverwriteArgs = (args?: Record<string, unknown>): boolean => {
  if (!isPlainRecord(args)) return false;
  if (args.overwrite === true || args.mode === 'overwrite') return true;
  return isPlainRecord(args.changes) && (args.changes.overwrite === true || args.changes.mode === 'overwrite');
};

const HIGH_RISK_AI_SETTINGS_KEYS = new Set<string>([
  'allowWellnessWrites',
  'allowLocalRecordsRead',
  'notesReadOnly',
  'autoLowRiskWrites',
  'enableWebSearch',
  'outboundPolicy',
  'externalFocusDeferralPolicy',
]);

/**
 * 写操作风险分级器（read / tier_a / tier_b / tier_c）。
 */
export const classifyWriteRisk = (input: ClassifyWriteRiskInput): AgentToolRiskTier => {
  const toolName = input.toolName.trim();

  if (
    toolName.startsWith('blocked.')
    || TIER_C_EXACT_TOOLS.has(toolName)
    || TIER_C_TOKEN_PATTERN.test(toolName)
    || hasExplicitTierCFlagDeep(input.args)
  ) {
    return 'tier_c';
  }
  if (READ_ONLY_EXACT_TOOLS.has(toolName)) {
    return 'read';
  }
  if (
    toolName === 'focus.floating_control'
    && isPlainRecord(input.args)
    && input.args.action === 'get_settings'
  ) {
    return 'read';
  }
  if (input.isProactiveSuggestion === true) return 'tier_b';
  if (isPlainRecord(input.args) && input.args.requireConfirmation === true) return 'tier_b';
  if (input.targetCount !== undefined && input.targetCount > 1) return 'tier_b';
  if (input.overwritesExisting === true || hasOverwriteArgs(input.args)) return 'tier_b';
  if (isTierBToolName(toolName)) return 'tier_b';
  if (toolName === 'task.updateFields' && hasHighImpactTaskFieldChange(input.args)) return 'tier_b';
  if (
    toolName === 'habit.update'
    && isPlainRecord(input.args)
    && (input.args.archived === true || (isPlainRecord(input.args.changes) && input.args.changes.archived === true))
  ) {
    return 'tier_b';
  }
  if (
    toolName === 'settings.update_public'
    && isPlainRecord(input.args)
    && (() => {
      const patch = isPlainRecord(input.args.patch) ? input.args.patch : input.args;
      const touchesHighRiskAi =
        isPlainRecord(patch.ai)
        && Object.entries(patch.ai).some(
          ([key, val]) => HIGH_RISK_AI_SETTINGS_KEYS.has(key) && val !== undefined,
        );
      const touchesFocusLock =
        isPlainRecord(patch.focus) && patch.focus.lock !== undefined;
      return touchesHighRiskAi || touchesFocusLock;
    })()
  ) {
    return 'tier_b';
  }
  if (TIER_A_EXACT_TOOLS.has(toolName)) {
    return input.autoLowRiskWrites === false ? 'tier_b' : 'tier_a';
  }
  return 'tier_b';
};

/* ---------- Canonical JSON, Idempotency Key & OCC ---------- */

export const canonicalizeJsonValue = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const val = record[key];
    if (val !== undefined) {
      sorted[key] = canonicalizeJsonValue(val);
    }
  }
  return sorted;
};

/**
 * 基于纯 TS SHA-256 生成确定性幂等键（兼容 Android/iOS Hermes，零 Node 依赖）。
 */
export const computeIdempotencyKey = (
  runId: string,
  toolCallId: string,
  toolName: string,
  args: Record<string, unknown>,
): string =>
  sha256Hex(
    JSON.stringify(
      canonicalizeJsonValue({
        runId,
        toolCallId,
        toolName,
        args,
      }),
    ),
  );

export interface ExpectedVersionRef {
  collection: string;
  entityId: string;
  date?: string;
  notePath?: string;
  role?: 'primary' | 'side_effect';
}

export interface VersionConflict {
  collection: string;
  entityId: string;
  expected: string | null;
  actual: string | null;
  reason: string;
}

export type VerifyExpectedVersionsResult =
  | { ok: true }
  | { ok: false; conflicts: VersionConflict[] };

interface VersionedEntityLike {
  id?: string;
  date?: string;
  updatedAt?: string;
  createdAt?: string;
  deletedAt?: string | null;
  archived?: boolean;
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const readEntityVersion = (item: VersionedEntityLike): string | null =>
  item.updatedAt ?? item.createdAt ?? null;

export const hashCanonicalEntity = (entity: unknown): string =>
  sha256Hex(JSON.stringify(canonicalizeJsonValue(entity)));

const lookupCollectionVersion = (
  snapshot: DBData,
  collection: string,
  entityId: string,
  date?: string,
): { exists: boolean; version: string | null; contentHash?: string | null } => {
  if (collection === 'journals') {
    const key = date ?? entityId.replace(/^journal:/, '');
    const journal: DailyJournal | undefined = snapshot.journals?.[key] ?? snapshot.journals?.[entityId];
    if (!journal) {
      return { exists: false, version: null };
    }
    return {
      exists: true,
      version: journal.updatedAt ?? null,
      contentHash: hashCanonicalEntity(journal),
    };
  }

  if (collection === 'settings') {
    return {
      exists: true,
      version: null,
      contentHash: hashCanonicalEntity(snapshot.settings ?? {}),
    };
  }

  if (collection === 'waterRecords') {
    const records: readonly DailyWater[] = snapshot.waterRecords ?? [];
    const byId = records.find((r) => r.id === entityId && !r.deletedAt);
    if (byId) {
      return {
        exists: true,
        version: readEntityVersion(byId),
        contentHash: hashCanonicalEntity(byId),
      };
    }
    for (const day of records) {
      if (day.deletedAt) continue;
      const intake = (day.intakes ?? []).find((item) => item.intakeId === entityId && !item.deletedAt);
      if (intake) {
        return {
          exists: true,
          version: intake.updatedAt ?? intake.createdAt ?? null,
          contentHash: hashCanonicalEntity(intake),
        };
      }
    }
    const targetDate = date ?? (ISO_DATE_PATTERN.test(entityId) ? entityId : undefined);
    if (targetDate) {
      const byDate = records.find((r) => r.date === targetDate && !r.deletedAt);
      if (byDate) {
        return {
          exists: true,
          version: readEntityVersion(byDate),
          contentHash: hashCanonicalEntity(byDate),
        };
      }
    }
    return { exists: false, version: null };
  }

  if (collection === 'sleepRecords') {
    const records: readonly SleepRecord[] = snapshot.sleepRecords ?? [];
    const byId = records.find((r) => r.id === entityId && !r.deletedAt);
    if (byId) {
      return {
        exists: true,
        version: readEntityVersion(byId),
        contentHash: hashCanonicalEntity(byId),
      };
    }
    const dateKey = ISO_DATE_PATTERN.test(entityId) ? entityId : date;
    if (dateKey) {
      const byDate = records.find((r) => r.date === dateKey && !r.deletedAt);
      if (byDate) {
        return {
          exists: true,
          version: readEntityVersion(byDate),
          contentHash: hashCanonicalEntity(byDate),
        };
      }
    }
    return { exists: false, version: null };
  }

  if (collection === 'weeklyReviews') {
    const reviews: readonly WeeklyReview[] = snapshot.weeklyReviews ?? [];
    const byId = reviews.find((r) => r.id === entityId && !r.deletedAt);
    if (byId) {
      return {
        exists: true,
        version: readEntityVersion(byId),
        contentHash: hashCanonicalEntity(byId),
      };
    }
    if (ISO_DATE_PATTERN.test(entityId)) {
      const byDate = reviews.find((r) => r.startDate === entityId && !r.deletedAt);
      if (byDate) {
        return {
          exists: true,
          version: readEntityVersion(byDate),
          contentHash: hashCanonicalEntity(byDate),
        };
      }
    }
    return { exists: false, version: null };
  }

  if (collection === 'habitRecords') {
    const records: readonly HabitRecord[] = snapshot.habitRecords ?? [];
    const byId = records.find((r) => r.id === entityId && !r.deletedAt);
    if (byId) {
      return {
        exists: true,
        version: readEntityVersion(byId),
        contentHash: hashCanonicalEntity(byId),
      };
    }
    const sepIdx = entityId.lastIndexOf(':');
    const compositeHabitId = sepIdx > 0 ? entityId.slice(0, sepIdx) : '';
    const compositeDate = sepIdx > 0 ? entityId.slice(sepIdx + 1) : '';
    const targetDate = ISO_DATE_PATTERN.test(compositeDate) ? compositeDate : date;
    if (compositeHabitId && targetDate) {
      const byHabitDate = records.find(
        (r) => r.habitId === compositeHabitId && r.date === targetDate && !r.deletedAt,
      );
      if (byHabitDate) {
        return {
          exists: true,
          version: readEntityVersion(byHabitDate),
          contentHash: hashCanonicalEntity(byHabitDate),
        };
      }
    }
    return { exists: false, version: null };
  }

  if (collection === 'reflectionLetters') {
    const letters: readonly ReflectionLetter[] = snapshot.reflectionLetters ?? [];
    const byId = letters.find((r) => r.id === entityId && !r.deletedAt);
    if (byId) {
      return {
        exists: true,
        version: readEntityVersion(byId),
        contentHash: hashCanonicalEntity(byId),
      };
    }
    const weekKey = ISO_DATE_PATTERN.test(entityId) ? entityId : date;
    if (weekKey) {
      const byWeekStart = letters.find((r) => r.weekStart === weekKey && !r.deletedAt);
      if (byWeekStart) {
        return {
          exists: true,
          version: readEntityVersion(byWeekStart),
          contentHash: hashCanonicalEntity(byWeekStart),
        };
      }
    }
    return { exists: false, version: null };
  }

  const rawCollection = (snapshot as unknown as Record<string, unknown>)[collection];
  if (!Array.isArray(rawCollection)) {
    return { exists: false, version: null };
  }
  const items = rawCollection as VersionedEntityLike[];
  const found =
    items.find((item) => item.id === entityId && !item.deletedAt)
    ?? (collection === 'habits' ? items.find((item) => item.id === entityId && item.archived === true) : undefined);
  if (!found) {
    return { exists: false, version: null };
  }
  return {
    exists: true,
    version: readEntityVersion(found),
    contentHash: hashCanonicalEntity(found),
  };
};

export const captureExpectedVersions = (
  snapshot: DBData,
  refs: readonly ExpectedVersionRef[],
): AgentExpectedVersion[] =>
  refs.map((ref) => {
    const entityId = ref.collection === 'journals' && !ref.entityId ? (ref.date ?? '') : ref.entityId;
    if (ref.collection === 'notesMeta') {
      return {
        collection: 'notesMeta',
        entityId: ref.notePath ?? entityId,
        notePath: ref.notePath ?? entityId,
        ...(ref.role ? { role: ref.role } : {}),
        expectedUpdatedAt: null,
        expectedContentHash: null,
      };
    }
    if (ref.collection === 'notes' || ref.notePath) {
      return {
        collection: 'notes',
        entityId: ref.notePath ?? entityId,
        notePath: ref.notePath ?? entityId,
        ...(ref.role ? { role: ref.role } : {}),
        expectedUpdatedAt: null,
        expectedContentHash: null,
      };
    }
    const lookup = lookupCollectionVersion(snapshot, ref.collection, entityId, ref.date);
    return {
      collection: ref.collection,
      entityId,
      ...(ref.date ? { date: ref.date } : {}),
      ...(ref.role ? { role: ref.role } : {}),
      expectedUpdatedAt: lookup.version,
      ...(lookup.contentHash !== undefined ? { expectedContentHash: lookup.contentHash } : {}),
    };
  });

export interface VerifyExpectedVersionsInput {
  snapshot: DBData;
  expectedVersions: readonly AgentExpectedVersion[];
  readNoteContentHash?: (notePath: string) => Promise<string | null>;
  readNoteMetaHash?: (notePath: string) => Promise<string | null>;
  readMemoryVersion?: (memoryId: string) => Promise<{ updatedAt: string | null; contentHash: string | null } | null>;
}

/**
 * 在恢复执行 Tier B 写操作前重新核验乐观并发锁（数据库记录、笔记内容哈希与记忆版本）。
 */
export const verifyExpectedVersions = async (
  input: VerifyExpectedVersionsInput,
): Promise<VerifyExpectedVersionsResult> => {
  const conflicts: VersionConflict[] = [];

  for (const expectedVersion of input.expectedVersions) {
    if (expectedVersion.collection === 'notesMeta') {
      const notePath = expectedVersion.notePath ?? expectedVersion.entityId;
      const expected = expectedVersion.expectedContentHash ?? expectedVersion.expectedUpdatedAt ?? null;
      if (!input.readNoteMetaHash) {
        conflicts.push({
          collection: 'notesMeta',
          entityId: expectedVersion.entityId,
          expected,
          actual: null,
          reason: 'note_meta_reader_unavailable',
        });
        continue;
      }
      const actual = await input.readNoteMetaHash(notePath);
      if (actual !== expected) {
        conflicts.push({
          collection: 'notesMeta',
          entityId: expectedVersion.entityId,
          expected,
          actual,
          reason: expected === null ? 'created_concurrently' : actual === null ? 'missing_or_deleted' : 'content_hash_mismatch',
        });
      }
      continue;
    }
    const isNote = expectedVersion.collection === 'notes' || typeof expectedVersion.notePath === 'string';
    if (isNote) {
      const notePath = expectedVersion.notePath ?? expectedVersion.entityId;
      const expected = expectedVersion.expectedContentHash ?? expectedVersion.expectedUpdatedAt ?? null;
      if (!input.readNoteContentHash) {
        conflicts.push({
          collection: 'notes',
          entityId: expectedVersion.entityId,
          expected,
          actual: null,
          reason: 'note_reader_unavailable',
        });
        continue;
      }
      const actual = await input.readNoteContentHash(notePath);
      if (actual !== expected) {
        conflicts.push({
          collection: 'notes',
          entityId: expectedVersion.entityId,
          expected,
          actual,
          reason: expected === null ? 'created_concurrently' : actual === null ? 'missing_or_deleted' : 'content_hash_mismatch',
        });
      }
      continue;
    }

    if (expectedVersion.collection === 'memoryItems') {
      const expectedUpdated = expectedVersion.expectedUpdatedAt ?? null;
      const expectedHash = expectedVersion.expectedContentHash ?? null;
      if (!input.readMemoryVersion) {
        conflicts.push({
          collection: 'memoryItems',
          entityId: expectedVersion.entityId,
          expected: expectedHash ?? expectedUpdated,
          actual: null,
          reason: 'memory_reader_unavailable',
        });
        continue;
      }
      const live = await input.readMemoryVersion(expectedVersion.entityId);
      if (expectedUpdated === null && expectedHash === null) {
        if (live !== null) {
          conflicts.push({
            collection: 'memoryItems',
            entityId: expectedVersion.entityId,
            expected: null,
            actual: live.updatedAt ?? live.contentHash,
            reason: 'created_concurrently',
          });
        }
        continue;
      }
      if (!live) {
        conflicts.push({
          collection: 'memoryItems',
          entityId: expectedVersion.entityId,
          expected: expectedHash ?? expectedUpdated,
          actual: null,
          reason: 'missing_or_deleted',
        });
        continue;
      }
      if (expectedUpdated !== null && live.updatedAt !== expectedUpdated) {
        conflicts.push({
          collection: 'memoryItems',
          entityId: expectedVersion.entityId,
          expected: expectedUpdated,
          actual: live.updatedAt,
          reason: 'version_mismatch',
        });
        continue;
      }
      if (expectedHash !== null && live.contentHash !== expectedHash) {
        conflicts.push({
          collection: 'memoryItems',
          entityId: expectedVersion.entityId,
          expected: expectedHash,
          actual: live.contentHash,
          reason: 'content_hash_mismatch',
        });
      }
      continue;
    }

    const actualState = lookupCollectionVersion(
      input.snapshot,
      expectedVersion.collection,
      expectedVersion.entityId,
      expectedVersion.date,
    );
    if (expectedVersion.expectedContentHash !== undefined) {
      const expectedHash = expectedVersion.expectedContentHash ?? null;
      const actualHash = actualState.exists ? (actualState.contentHash ?? actualState.version ?? null) : null;
      if (actualHash !== expectedHash) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected: expectedHash,
          actual: actualHash,
          reason: expectedHash === null ? 'created_concurrently' : !actualState.exists ? 'missing_or_deleted' : 'version_mismatch',
        });
      }
      continue;
    }

    const expected = expectedVersion.expectedUpdatedAt ?? null;
    const actual = actualState.exists ? actualState.version : null;
    if (expected === null) {
      if (actualState.exists) {
        conflicts.push({
          collection: expectedVersion.collection,
          entityId: expectedVersion.entityId,
          expected: null,
          actual,
          reason: 'created_concurrently',
        });
      }
      continue;
    }
    if (!actualState.exists) {
      conflicts.push({
        collection: expectedVersion.collection,
        entityId: expectedVersion.entityId,
        expected,
        actual: null,
        reason: 'missing_or_deleted',
      });
    } else if (actual !== expected) {
      conflicts.push({
        collection: expectedVersion.collection,
        entityId: expectedVersion.entityId,
        expected,
        actual,
        reason: 'version_mismatch',
      });
    }
  }

  return conflicts.length === 0 ? { ok: true } : { ok: false, conflicts };
};
