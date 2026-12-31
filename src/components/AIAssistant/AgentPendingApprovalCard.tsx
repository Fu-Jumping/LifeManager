import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DSCheckbox, DSInput, DSTag, DSTextarea, FigmaIcon } from '../design-system';
import { isDateKeyedArgLocked } from '../../shared/ai/dateKeyedLock';
import {
  CheckIcon,
  CloseIcon,
  LoaderIcon,
  PenLineIcon,
  RefreshIcon,
  ShieldAlertIcon,
} from './aiWorkbenchIcons';
import type { AgentPendingActionDraft, AgentPendingRunSummary } from '../../types/aiAgent';

export interface AgentPendingApprovalApproveInput {
  runId: string;
  approvedToolCallIds: string[];
  modifiedArgsByToolCallId: Record<string, Record<string, unknown>>;
}

export type AgentPendingApprovalEditableFieldKey =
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

export type AgentPendingApprovalEditedValues = Record<
  string,
  Partial<Record<AgentPendingApprovalEditableFieldKey, string>>
>;

export interface AgentPendingApprovalDraftState {
  selectedToolCallIds: string[];
  editedValuesByToolCallId: AgentPendingApprovalEditedValues;
}

export interface AgentPendingApprovalCardProps {
  pendingRun: AgentPendingRunSummary;
  busy?: boolean;
  conflictMessage?: string | null;
  /** full：右栏完整表单编辑器；inline-summary：流内可勾选摘要卡（隐藏表单输入框，支持逐项勾选与直接确认执行，复杂编辑可跳转右栏工作台）。 */
  presentation?: 'full' | 'inline-summary';
  /** 受控已勾选工具调用 ID（传入时由父级在流内摘要卡与工作台细调卡之间共享）。 */
  selectedToolCallIds?: readonly string[];
  /** 受控字段修改草稿（传入时由父级共享，避免工作台细调后在流内确认丢弃改动）。 */
  editedValuesByToolCallId?: AgentPendingApprovalEditedValues;
  onSelectedToolCallIdsChange?: (runId: string, nextIds: string[]) => void;
  onEditedValuesChange?: (
    runId: string,
    nextEditedValues: AgentPendingApprovalEditedValues,
  ) => void;
  onOpenInInspector?: () => void;
  onApprove: (input: AgentPendingApprovalApproveInput) => void;
  onReject: (runId: string) => void;
  onRefreshOnConflict?: (runId: string) => void;
}

type EditableFieldKey = AgentPendingApprovalEditableFieldKey;

interface EditableFieldSchemaEntry {
  field: EditableFieldKey;
  label: string;
  control: 'text' | 'textarea' | 'number';
  placeholder?: string;
}

interface EditableFieldSpec extends EditableFieldSchemaEntry {
  initialValue: string;
  initialIsNull: boolean;
  allowNull: boolean;
  valueType: 'string' | 'number';
  nestedInChanges: boolean;
  readOnly: boolean;
}

/** 允许显式传 null 清空原值的工具字段清单（与后端工具参数校验对齐）。 */
const NULLABLE_FIELDS_BY_TOOL: Readonly<Record<string, ReadonlySet<EditableFieldKey>>> = {
  'diet.update': new Set<EditableFieldKey>(['calories', 'cost']),
  'focusLog.replace': new Set<EditableFieldKey>(['content']),
};

/** Schema 驱动的可编辑字段定义：按字段出现顺序声明，工具草稿 args 或 args.changes 命中即自动渲染编辑控件。 */
const EDITABLE_FIELD_SCHEMA: readonly EditableFieldSchemaEntry[] = [
  { field: 'title', label: '标题', control: 'text' },
  { field: 'name', label: '名称', control: 'text' },
  { field: 'planDate', label: '计划日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'startDate', label: '开始日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'endDate', label: '结束日期', control: 'text', placeholder: '日期，如 2026-05-17' },
  { field: 'dueDate', label: '截止日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'targetDate', label: '目标日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'weekStart', label: '周起始日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'weekStartDate', label: '周开始日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'weekEnd', label: '周结束日期', control: 'text', placeholder: '日期，如 2026-05-16' },
  { field: 'weekEndDate', label: '周截止日期', control: 'text', placeholder: '日期，如 2026-05-16' },
  { field: 'date', label: '日期', control: 'text', placeholder: '日期，如 2026-05-10' },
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

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isFieldNullableForTool = (toolName: string, field: EditableFieldKey): boolean =>
  Boolean(NULLABLE_FIELDS_BY_TOOL[toolName]?.has(field));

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

const extractEditableFields = (
  toolName: string,
  args: Record<string, unknown>,
  expectedVersions?: ReadonlyArray<{ collection: string }>,
): EditableFieldSpec[] => {
  // summary.export_image 采用受管目录只读摘要展示，严禁渲染任何任意路径或原始参数输入框。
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

const REQUIRED_NON_EMPTY_STRING_FIELDS = new Set<EditableFieldKey>(['title', 'name', 'content']);

const STRICT_DATE_FIELDS = new Set<EditableFieldKey>([
  'planDate',
  'startDate',
  'endDate',
  'dueDate',
  'targetDate',
  'weekStart',
  'weekStartDate',
  'weekEnd',
  'weekEndDate',
  'date',
]);

const STRICT_TIME_FIELDS = new Set<EditableFieldKey>([
  'startTime',
  'endTime',
  'bedTime',
  'wakeTime',
  'time',
]);

const MIN_POSITIVE_NUMERIC_FIELDS = new Set<EditableFieldKey>([
  'duration',
  'amount',
]);

const MAX_NUMERIC_FIELD_VALUE = 1_000_000_000;

const MAX_TEXT_LENGTH_BY_FIELD: Partial<Record<EditableFieldKey, number>> = {
  title: 200,
  name: 200,
  memo: 200,
  description: 5000,
  note: 5000,
  content: 50_000,
};

const getNumericLowerBound = (field: EditableFieldKey): number =>
  (MIN_POSITIVE_NUMERIC_FIELDS.has(field) ? 1 : 0);

const getNumericUpperBound = (toolName: string, field: EditableFieldKey): number => {
  if (toolName.startsWith('focusLog.') && field === 'duration') return 1439;
  if (toolName === 'water.setAmount' && field === 'amount') return 20_000;
  if (field === 'calories') return 20_000;
  if (field === 'cost') return 100_000;
  if (field === 'estimatedTime' || field === 'estimatedMinutes') return 100_000;
  return MAX_NUMERIC_FIELD_VALUE;
};

const isValidStrictIsoDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day
  );
};

const isValidIsoDateTime = (value: string): boolean => {
  const match = /^(\d{4}-\d{2}-\d{2})\s+(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.exec(value);
  if (!match) {
    return false;
  }
  return isValidStrictIsoDate(match[1]);
};

const isTaskDomainTool = (toolName: string): boolean =>
  toolName.startsWith('task.')
  || toolName.startsWith('tasks.')
  || toolName.startsWith('taskOccurrence.');

const isValidStrictTime = (value: string, allow24 = false): boolean => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (allow24 && hour === 24 && minute === 0) {
    return true;
  }
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
};

const toClockMinutes = (clockTime: string): number => {
  const [hours, minutes] = clockTime.split(':').map(Number);
  return hours * 60 + minutes;
};

const computeClockDurationMinutes = (startTime: string, endTime: string): number => {
  const start = toClockMinutes(startTime);
  const end = toClockMinutes(endTime);
  return end > start ? end - start : end + 24 * 60 - start;
};

const isPlausibleCrossMidnightRange = (startTime: string, endTime: string): boolean => {
  const start = toClockMinutes(startTime);
  const end = toClockMinutes(endTime);
  if (end >= start) {
    return false;
  }
  const span = end + 24 * 60 - start;
  return start >= 12 * 60 && span > 0 && span <= 12 * 60;
};

const validateEditedFieldValue = (
  toolName: string,
  spec: EditableFieldSpec,
  rawValue: string,
): string | null => {
  if (spec.readOnly) {
    return null;
  }
  const trimmed = rawValue.trim();
  if (spec.allowNull && !trimmed) {
    return null;
  }
  if (spec.valueType === 'number') {
    if (!trimmed) {
      return `请输入有效的${spec.label}`;
    }
    const numeric = Number(trimmed);
    const minValue = getNumericLowerBound(spec.field);
    const maxValue = getNumericUpperBound(toolName, spec.field);
    if (!Number.isFinite(numeric) || numeric < 0) {
      return `${spec.label}必须是非负数字`;
    }
    if (numeric < minValue) {
      return `${spec.label}不能小于 ${minValue}`;
    }
    if (numeric > maxValue) {
      return `${spec.label}不能超过 ${maxValue}`;
    }
    if (
      (
        spec.field === 'calories'
        || spec.field === 'estimatedTime'
        || spec.field === 'estimatedMinutes'
        || (toolName === 'water.setAmount' && spec.field === 'amount')
        || (toolName.startsWith('focusLog.') && spec.field === 'duration')
      )
      && !Number.isInteger(numeric)
    ) {
      return `${spec.label}必须为非负整数`;
    }
    return null;
  }
  const maxTextLength = spec.field === 'memo' && toolName.startsWith('sleep.')
    ? 200
    : MAX_TEXT_LENGTH_BY_FIELD[spec.field];
  if (maxTextLength !== undefined && rawValue.length > maxTextLength) {
    return `${spec.label}不能超过 ${maxTextLength} 个字符`;
  }
  if (REQUIRED_NON_EMPTY_STRING_FIELDS.has(spec.field)) {
    if (!trimmed) {
      return `${spec.label}不能为空`;
    }
    return null;
  }
  if (STRICT_DATE_FIELDS.has(spec.field)) {
    if (!trimmed && !spec.initialValue.trim()) {
      return null;
    }
    if (toolName === 'countdown.upsert' && spec.field === 'targetDate') {
      if (!isValidStrictIsoDate(trimmed) && !isValidIsoDateTime(trimmed)) {
        return `${spec.label}必须为有效日期（YYYY-MM-DD）或日期时间（YYYY-MM-DD HH:mm[:ss]）`;
      }
      return null;
    }
    if (!isValidStrictIsoDate(trimmed)) {
      return `${spec.label}必须为有效日期（YYYY-MM-DD）`;
    }
    return null;
  }
  if (STRICT_TIME_FIELDS.has(spec.field)) {
    if (!trimmed && !spec.initialValue.trim()) {
      return null;
    }
    const allow24 = spec.field === 'endTime' && isTaskDomainTool(toolName);
    if (!isValidStrictTime(trimmed, allow24)) {
      return allow24
        ? `${spec.label}必须为有效时间（HH:mm，00:00-24:00）`
        : `${spec.label}必须为有效时间（HH:mm，00:00-23:59）`;
    }
    return null;
  }
  return null;
};

const validateFields = (
  toolName: string,
  draftArgs: Record<string, unknown>,
  specs: readonly EditableFieldSpec[],
  edited?: Partial<Record<EditableFieldKey, string>>,
): Map<EditableFieldKey, string> => {
  const errors = new Map<EditableFieldKey, string>();
  const specByField = new Map<EditableFieldKey, EditableFieldSpec>();
  const valueByField = new Map<EditableFieldKey, string>();

  for (const spec of specs) {
    specByField.set(spec.field, spec);
    const currentValue = edited?.[spec.field] ?? spec.initialValue;
    valueByField.set(spec.field, currentValue);
    const err = validateEditedFieldValue(toolName, spec, currentValue);
    if (err) {
      errors.set(spec.field, err);
    }
  }

  const startDateSpec = specByField.get('startDate');
  const endDateSpec = specByField.get('endDate');
  const bedTimeSpec = specByField.get('bedTime');
  const wakeTimeSpec = specByField.get('wakeTime');
  if (
    toolName.startsWith('sleep.')
    && bedTimeSpec
    && wakeTimeSpec
    && (!bedTimeSpec.readOnly || !wakeTimeSpec.readOnly)
  ) {
    const bedTime = (valueByField.get('bedTime') ?? '').trim();
    const wakeTime = (valueByField.get('wakeTime') ?? '').trim();
    if (
      !errors.has('bedTime')
      && !errors.has('wakeTime')
      && bedTime
      && wakeTime
      && isValidStrictTime(bedTime)
      && isValidStrictTime(wakeTime)
      && bedTime === wakeTime
    ) {
      errors.set(wakeTimeSpec.readOnly ? 'bedTime' : 'wakeTime', '起床时间不能与入睡时间相同');
    }
  }
  let hasMultiDaySpan = false;
  if (startDateSpec && endDateSpec && (!startDateSpec.readOnly || !endDateSpec.readOnly)) {
    const startDate = (valueByField.get('startDate') ?? '').trim();
    const endDate = (valueByField.get('endDate') ?? '').trim();
    if (
      !errors.has('startDate')
      && !errors.has('endDate')
      && startDate
      && endDate
      && isValidStrictIsoDate(startDate)
      && isValidStrictIsoDate(endDate)
    ) {
      if (endDate < startDate) {
        errors.set(endDateSpec.readOnly ? 'startDate' : 'endDate', '结束日期不能早于开始日期');
      } else if (endDate > startDate) {
        hasMultiDaySpan = true;
      }
    }
  }

  const startTimeSpec = specByField.get('startTime');
  const endTimeSpec = specByField.get('endTime');
  let spanMinutes: number | null = null;
  if (
    !hasMultiDaySpan
    && startTimeSpec
    && endTimeSpec
    && (!startTimeSpec.readOnly || !endTimeSpec.readOnly)
  ) {
    const startTime = (valueByField.get('startTime') ?? '').trim();
    const endTime = (valueByField.get('endTime') ?? '').trim();
    const isTaskTool = isTaskDomainTool(toolName);
    if (
      !errors.has('startTime')
      && !errors.has('endTime')
      && startTime
      && endTime
      && isValidStrictTime(startTime)
      && isValidStrictTime(endTime, isTaskTool)
    ) {
      const supportsCrossMidnight =
        toolName.startsWith('focusLog.') || draftArgs.allowCrossMidnight === true;
      if (isTaskTool) {
        // 与 sharedToolUtils.ts / tasks.ts 任务域校验对齐：允许 endTime === '24:00' 与跨午夜时段，仅禁止起止完全相同。
        if (endTime === startTime) {
          errors.set(endTimeSpec.readOnly ? 'startTime' : 'endTime', '结束时间不能与开始时间相同');
        } else {
          spanMinutes = computeClockDurationMinutes(startTime, endTime);
        }
      } else if (supportsCrossMidnight) {
        if (endTime === startTime) {
          errors.set(endTimeSpec.readOnly ? 'startTime' : 'endTime', '结束时间不能与开始时间相同');
        } else if (
          endTime < startTime
          && !(draftArgs.allowCrossMidnight === true || isPlausibleCrossMidnightRange(startTime, endTime))
        ) {
          errors.set(
            endTimeSpec.readOnly ? 'startTime' : 'endTime',
            '结束时间早于开始时间；如确系跨午夜请确认时间范围',
          );
        } else {
          spanMinutes = computeClockDurationMinutes(startTime, endTime);
        }
      } else if (endTime <= startTime) {
        errors.set(endTimeSpec.readOnly ? 'startTime' : 'endTime', '结束时间必须晚于开始时间');
      } else {
        spanMinutes = computeClockDurationMinutes(startTime, endTime);
      }
    }
  }

  if (toolName.startsWith('focusLog.') && spanMinutes !== null && !errors.has('duration')) {
    const durationRaw = (valueByField.get('duration') ?? '').trim();
    if (durationRaw) {
      const durationNum = Number(durationRaw);
      if (Number.isFinite(durationNum) && durationNum > spanMinutes) {
        errors.set('duration', '时长不能超过起止时间跨度');
      }
    }
  }

  return errors;
};

const serializeEditedFieldValue = (
  toolName: string,
  spec: EditableFieldSpec,
  rawValue: string,
): { ok: true; value: unknown } | { ok: false } => {
  if (validateEditedFieldValue(toolName, spec, rawValue)) {
    return { ok: false };
  }
  const trimmed = rawValue.trim();
  if (spec.allowNull && !trimmed) {
    return { ok: true, value: null };
  }
  if (spec.valueType === 'number') {
    const numeric = Number(trimmed);
    const minValue = getNumericLowerBound(spec.field);
    const maxValue = getNumericUpperBound(toolName, spec.field);
    if (
      !trimmed
      || !Number.isFinite(numeric)
      || numeric < minValue
      || numeric > maxValue
      || (spec.field === 'calories' && !Number.isInteger(numeric))
    ) {
      return { ok: false };
    }
    return { ok: true, value: numeric };
  }
  if (STRICT_DATE_FIELDS.has(spec.field) || STRICT_TIME_FIELDS.has(spec.field)) {
    return { ok: true, value: trimmed };
  }
  return { ok: true, value: rawValue };
};

const buildActionSignature = (pendingRun: AgentPendingRunSummary): string =>
  `${pendingRun.runId}::${pendingRun.updatedAt}::${pendingRun.pendingActions.map((item) => item.toolCallId).join(',')}`;

/**
 * Tier B 待确认操作审批卡：支持逐项勾选、Schema 驱动工作台字段编辑、冲突告警与刷新恢复。
 */
export const AgentPendingApprovalCard = ({
  pendingRun,
  busy = false,
  conflictMessage,
  presentation = 'full',
  selectedToolCallIds: controlledSelectedToolCallIds,
  editedValuesByToolCallId: controlledEditedValuesByToolCallId,
  onSelectedToolCallIdsChange,
  onEditedValuesChange,
  onOpenInInspector,
  onApprove,
  onReject,
  onRefreshOnConflict,
}: AgentPendingApprovalCardProps) => {
  const instanceId = useId();
  const actionSignature = buildActionSignature(pendingRun);
  const isSelectionControlled = controlledSelectedToolCallIds !== undefined;
  const isEditsControlled = controlledEditedValuesByToolCallId !== undefined;
  const submittingRef = useRef(false);
  const busyRef = useRef(busy);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const expiresAtMs = Date.parse(pendingRun.expiresAt);
  const isExpired =
    pendingRun.status === 'expired'
    || (Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs);
  const isExpiredRef = useRef(isExpired);

  useEffect(() => {
    busyRef.current = busy;
    isExpiredRef.current = isExpired;
    if (!busy) {
      submittingRef.current = false;
    }
  }, [busy, isExpired, actionSignature, conflictMessage]);

  useEffect(() => {
    let cancelled = false;
    let timerId: number | undefined;

    const syncNow = () => {
      if (cancelled) {
        return;
      }
      const nextNow = Date.now();
      setNowMs((prev) => (prev === nextNow ? prev : nextNow));
    };

    const scheduleNextTick = () => {
      if (
        cancelled
        || typeof window === 'undefined'
        || pendingRun.status === 'expired'
        || !Number.isFinite(expiresAtMs)
      ) {
        return;
      }
      const remainingMs = expiresAtMs - Date.now();
      if (remainingMs <= 0) {
        return;
      }
      const delayMs = Math.min(60_000, Math.max(100, remainingMs + 50));
      timerId = window.setTimeout(() => {
        if (cancelled) {
          return;
        }
        syncNow();
        scheduleNextTick();
      }, delayMs);
    };

    const reschedule = () => {
      syncNow();
      if (timerId !== undefined && typeof window !== 'undefined') {
        window.clearTimeout(timerId);
        timerId = undefined;
      }
      scheduleNextTick();
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        reschedule();
      }
    };

    syncNow();
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', reschedule);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    scheduleNextTick();

    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', reschedule);
        if (timerId !== undefined) {
          window.clearTimeout(timerId);
        }
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [expiresAtMs, pendingRun.status]);

  const [uncontrolledSelectedIds, setUncontrolledSelectedIds] = useState<string[]>(() =>
    pendingRun.pendingActions.map((action) => action.toolCallId));
  const [uncontrolledEditedValues, setUncontrolledEditedValues] = useState<
    AgentPendingApprovalEditedValues
  >({});

  const pendingActionsRef = useRef(pendingRun.pendingActions);
  useEffect(() => {
    pendingActionsRef.current = pendingRun.pendingActions;
  }, [pendingRun.pendingActions]);

  useEffect(() => {
    if (!isSelectionControlled) {
      setUncontrolledSelectedIds(pendingActionsRef.current.map((action) => action.toolCallId));
    }
    if (!isEditsControlled) {
      setUncontrolledEditedValues({});
    }
  }, [actionSignature, isEditsControlled, isSelectionControlled]);

  const selectedToolCallIds = isSelectionControlled
    ? controlledSelectedToolCallIds
    : uncontrolledSelectedIds;
  const editedValuesByToolCallId = isEditsControlled
    ? controlledEditedValuesByToolCallId
    : uncontrolledEditedValues;

  const editableFieldsByToolCallId = useMemo(() => {
    const map = new Map<string, EditableFieldSpec[]>();
    for (const draft of pendingRun.pendingActions) {
      map.set(
        draft.toolCallId,
        extractEditableFields(draft.toolName, draft.args, draft.expectedVersions),
      );
    }
    return map;
  }, [pendingRun.pendingActions]);

  const selectedSet = useMemo(() => new Set(selectedToolCallIds), [selectedToolCallIds]);
  const validationErrorsByFieldKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const draft of pendingRun.pendingActions) {
      if (!selectedSet.has(draft.toolCallId)) {
        continue;
      }
      const specs = editableFieldsByToolCallId.get(draft.toolCallId) ?? [];
      const edited = editedValuesByToolCallId[draft.toolCallId];
      const fieldErrors = validateFields(draft.toolName, draft.args, specs, edited);
      for (const [field, err] of fieldErrors.entries()) {
        map.set(`${draft.toolCallId}:${field}`, err);
      }
    }
    return map;
  }, [editableFieldsByToolCallId, editedValuesByToolCallId, pendingRun.pendingActions, selectedSet]);

  const hasConflict = Boolean(conflictMessage && conflictMessage.trim().length > 0);
  const controlsDisabled = busy || isExpired;
  const canApprove =
    !busy
    && !isExpired
    && selectedToolCallIds.length > 0
    && validationErrorsByFieldKey.size === 0;
  const isInlineSummary = presentation === 'inline-summary';
  const totalActions = pendingRun.pendingActions.length;
  const approveButtonLabel = isInlineSummary && totalActions > 1
    ? `确认执行（已选 ${selectedToolCallIds.length}/${totalActions} 项）`
    : '确认执行';

  const toggleActionSelection = (toolCallId: string, checked: boolean) => {
    const computeNext = (current: readonly string[]): string[] => {
      if (checked) {
        return current.includes(toolCallId) ? [...current] : [...current, toolCallId];
      }
      return current.filter((id) => id !== toolCallId);
    };

    if (isSelectionControlled) {
      onSelectedToolCallIdsChange?.(pendingRun.runId, computeNext(selectedToolCallIds));
      return;
    }

    setUncontrolledSelectedIds((current) => {
      const next = computeNext(current);
      onSelectedToolCallIdsChange?.(pendingRun.runId, next);
      return next;
    });
  };

  const updateFieldValue = (toolCallId: string, field: EditableFieldKey, value: string) => {
    const computeNext = (
      current: AgentPendingApprovalEditedValues,
    ): AgentPendingApprovalEditedValues => ({
      ...current,
      [toolCallId]: {
        ...current[toolCallId],
        [field]: value,
      },
    });

    if (isEditsControlled) {
      onEditedValuesChange?.(pendingRun.runId, computeNext(editedValuesByToolCallId));
      return;
    }

    setUncontrolledEditedValues((current) => {
      const next = computeNext(current);
      onEditedValuesChange?.(pendingRun.runId, next);
      return next;
    });
  };

  const handleApproveClick = () => {
    if (busyRef.current || submittingRef.current || isExpiredRef.current) {
      return;
    }

    const approvedIds: string[] = [];
    const modifiedArgsByToolCallId: Record<string, Record<string, unknown>> = {};

    for (const draft of pendingRun.pendingActions) {
      if (!selectedSet.has(draft.toolCallId)) {
        continue;
      }
      approvedIds.push(draft.toolCallId);

      const specs = editableFieldsByToolCallId.get(draft.toolCallId) ?? [];
      const edited = editedValuesByToolCallId[draft.toolCallId];
      if (validateFields(draft.toolName, draft.args, specs, edited).size > 0) {
        return;
      }
      if (!edited || specs.length === 0) {
        continue;
      }

      const topLevelDiff: Record<string, unknown> = {};
      const nestedDiff: Record<string, unknown> = {};

      for (const spec of specs) {
        if (spec.readOnly) {
          continue;
        }
        const nextVal = edited[spec.field];
        if (nextVal !== undefined && nextVal !== spec.initialValue) {
          const serialized = serializeEditedFieldValue(draft.toolName, spec, nextVal);
          if (!serialized.ok) {
            return;
          }
          if (spec.nestedInChanges) {
            nestedDiff[spec.field] = serialized.value;
          } else {
            topLevelDiff[spec.field] = serialized.value;
          }
        }
      }

      const hasTopLevel = Object.keys(topLevelDiff).length > 0;
      const hasNested = Object.keys(nestedDiff).length > 0;
      if (hasTopLevel || hasNested) {
        const merged: Record<string, unknown> = { ...topLevelDiff };
        if (hasNested && isPlainRecord(draft.args.changes)) {
          merged.changes = {
            ...draft.args.changes,
            ...nestedDiff,
          };
        }
        modifiedArgsByToolCallId[draft.toolCallId] = merged;
      }
    }

    if (approvedIds.length === 0) {
      return;
    }

    submittingRef.current = true;
    try {
      const maybePromise = onApprove({
        runId: pendingRun.runId,
        approvedToolCallIds: approvedIds,
        modifiedArgsByToolCallId,
      }) as unknown;
      if (maybePromise && typeof (maybePromise as Promise<unknown>).finally === 'function') {
        void (maybePromise as Promise<unknown>)
          .finally(() => {
            if (!busyRef.current) {
              submittingRef.current = false;
            }
          })
          .catch(() => undefined);
      } else {
        queueMicrotask(() => {
          if (!busyRef.current) {
            submittingRef.current = false;
          }
        });
      }
    } catch (error) {
      submittingRef.current = false;
      throw error;
    }
  };

  const handleRejectClick = () => {
    if (busyRef.current || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    try {
      const maybePromise = onReject(pendingRun.runId) as unknown;
      if (maybePromise && typeof (maybePromise as Promise<unknown>).finally === 'function') {
        void (maybePromise as Promise<unknown>)
          .finally(() => {
            if (!busyRef.current) {
              submittingRef.current = false;
            }
          })
          .catch(() => undefined);
      } else {
        queueMicrotask(() => {
          if (!busyRef.current) {
            submittingRef.current = false;
          }
        });
      }
    } catch (error) {
      submittingRef.current = false;
      throw error;
    }
  };

  const handleRefreshClick = () => {
    if (busyRef.current || submittingRef.current || isExpired || !onRefreshOnConflict) {
      return;
    }
    submittingRef.current = true;
    try {
      const maybePromise = onRefreshOnConflict(pendingRun.runId) as unknown;
      if (maybePromise && typeof (maybePromise as Promise<unknown>).finally === 'function') {
        void (maybePromise as Promise<unknown>)
          .finally(() => {
            if (!busyRef.current) {
              submittingRef.current = false;
            }
          })
          .catch(() => undefined);
      } else {
        queueMicrotask(() => {
          if (!busyRef.current) {
            submittingRef.current = false;
          }
        });
      }
    } catch (error) {
      submittingRef.current = false;
      throw error;
    }
  };

  const renderExportPreview = (draft: AgentPendingActionDraft) => {
    const preview = draft.exportPreview;
    const rawTemplate = typeof draft.args.template === 'string' ? draft.args.template : 'daily';
    const fallbackTemplateLabels: Record<string, string> = {
      daily: '每日总结',
      weekly: '每周总结',
      monthly: '每月总结',
      range: '自定义区间总结',
    };
    const templateLabel = preview?.templateLabel || fallbackTemplateLabels[rawTemplate] || '总结图片';
    const rangeLabel =
      preview?.rangeLabel
      || (typeof draft.args.date === 'string'
        ? draft.args.date
        : typeof draft.args.startDate === 'string' && typeof draft.args.endDate === 'string'
          ? `${draft.args.startDate} ~ ${draft.args.endDate}`
          : '');
    const targetDir = preview?.targetDir || '';
    const expectedFileName = preview?.expectedFileName || '';
    const reason = preview?.reason || '';

    return (
      <div
        data-testid={`ai-agent-export-preview-${draft.toolCallId}`}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          paddingLeft: 24,
          minWidth: 0,
          fontSize: 12,
          color: 'var(--lm-paper-text-secondary)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <DSTag color="themed" size="sm">
            {templateLabel}
          </DSTag>
          {rangeLabel ? (
            <span style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--lm-paper-text)' }}>
              {rangeLabel}
            </span>
          ) : null}
        </div>
        {expectedFileName ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <FigmaIcon name="file-image" size={13} />
            <span style={{ color: 'var(--lm-paper-text)', fontWeight: 500, overflowWrap: 'anywhere' }}>
              {expectedFileName}
            </span>
          </div>
        ) : null}
        {targetDir ? (
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}
            title={targetDir}
          >
            <FigmaIcon name="folder-open" size={13} />
            <span style={{ overflowWrap: 'anywhere' }}>{targetDir}</span>
          </div>
        ) : null}
        {reason ? (
          <div style={{ color: 'var(--lm-paper-text-tertiary)' }}>{reason}</div>
        ) : null}
      </div>
    );
  };

  const renderDraftRow = (draft: AgentPendingActionDraft) => {
    const checked = selectedSet.has(draft.toolCallId);
    const specs = editableFieldsByToolCallId.get(draft.toolCallId) ?? [];
    const edited = editedValuesByToolCallId[draft.toolCallId];
    const isSummaryExportDraft = draft.toolName === 'summary.export_image';
    const showInlineEditors = !isInlineSummary && !isSummaryExportDraft && specs.length > 0;
    const safeLabel = typeof draft.label === 'string' && draft.label.trim()
      ? draft.label.trim()
      : '待确认操作';
    const trimmedSummary = typeof draft.summary === 'string' ? draft.summary.trim() : '';
    const showSummary = !isSummaryExportDraft && trimmedSummary.length > 0 && trimmedSummary !== safeLabel;

    return (
      <div
        key={draft.toolCallId}
        className={`aiwb-fieldcard${isInlineSummary ? ' aiwb-fieldcard--summary' : ''}${checked ? '' : ' aiwb-fieldcard--dimmed'}`}
        role="group"
        aria-label={safeLabel}
        data-testid={`ai-agent-pending-action-${draft.toolCallId}`}
        data-selected={checked ? 'true' : 'false'}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: showInlineEditors ? 8 : 4,
          minWidth: 0,
          opacity: checked ? 1 : 0.58,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: isInlineSummary ? 2 : 4,
            minWidth: 0,
            overflowWrap: 'anywhere',
          }}
        >
          <DSCheckbox
            checked={checked}
            disabled={controlsDisabled}
            onChange={(nextChecked) => toggleActionSelection(draft.toolCallId, nextChecked)}
          >
            <span style={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
              {safeLabel}
            </span>
          </DSCheckbox>
          {isSummaryExportDraft ? renderExportPreview(draft) : null}
          {showSummary ? (
            <p
              className="aiwb-card__subtitle"
              style={{
                whiteSpace: 'normal',
                paddingLeft: 24,
                minWidth: 0,
                overflowWrap: 'anywhere',
              }}
            >
              {draft.summary}
            </p>
          ) : null}
        </div>
        {showInlineEditors ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 24, minWidth: 0 }}>
            {specs.map((spec) => {
              const inputId = `${instanceId}-${draft.toolCallId}-${spec.field}`;
              const currentValue = edited?.[spec.field] ?? spec.initialValue;
              const fieldError = validationErrorsByFieldKey.get(`${draft.toolCallId}:${spec.field}`);
              const fieldDisabled = controlsDisabled || spec.readOnly;
              const willClearNull = spec.allowNull && currentValue.trim() === '';
              const labelText = spec.readOnly
                ? `${spec.label}（不可更改）`
                : willClearNull
                  ? `${spec.label}（将清空）`
                  : spec.label;
              const placeholderText = spec.allowNull && !spec.readOnly
                ? '留空将清空原值'
                : spec.placeholder;
              return (
                <div
                  key={spec.field}
                  style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}
                >
                  <label
                    htmlFor={inputId}
                    style={{
                      fontSize: 12,
                      fontWeight: 500,
                      color: 'var(--awb-text-muted)',
                    }}
                  >
                    {labelText}
                  </label>
                  {spec.control === 'textarea' ? (
                    <DSTextarea
                      id={inputId}
                      size="sm"
                      rows={3}
                      disabled={fieldDisabled}
                      value={currentValue}
                      placeholder={placeholderText}
                      onChange={(event) =>
                        updateFieldValue(draft.toolCallId, spec.field, event.target.value)
                      }
                    />
                  ) : (
                    <DSInput
                      id={inputId}
                      size="sm"
                      disabled={fieldDisabled}
                      inputMode={spec.control === 'number' ? 'decimal' : undefined}
                      value={currentValue}
                      placeholder={placeholderText}
                      onChange={(event) =>
                        updateFieldValue(draft.toolCallId, spec.field, event.target.value)
                      }
                    />
                  )}
                  {fieldError ? (
                    <span
                      role="alert"
                      data-testid={`ai-agent-field-error-${draft.toolCallId}-${spec.field}`}
                      style={{ fontSize: 12, color: 'var(--awb-danger, #dc2626)' }}
                    >
                      {fieldError}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <section
      className="aiwb-card aiwb-card--selected"
      role="group"
      aria-label="待确认执行操作"
      data-testid={`ai-agent-pending-approval-${pendingRun.runId}`}
    >
      <div className="aiwb-card__main">
        <span className="aiwb-card__icon" aria-hidden="true">
          <ShieldAlertIcon size={16} strokeWidth={2.1} />
        </span>
        <div className="aiwb-card__spacer" style={{ justifyContent: 'space-between', gap: 8 }}>
          <p className="aiwb-card__title">待确认执行</p>
          <span
            className="aiwb-card__badge"
            data-testid={`ai-agent-pending-count-${pendingRun.runId}`}
            style={{ fontVariantNumeric: 'tabular-nums', marginLeft: 0 }}
          >
            {`已选 ${selectedToolCallIds.length}/${pendingRun.pendingActions.length} 项`}
          </span>
        </div>
      </div>

      <div className="aiwb-card__body">
        {isExpired ? (
          <div
            className="aiwb-candidate-alert aiwb-candidate-alert--error"
            role="alert"
            data-testid={`ai-agent-expired-${pendingRun.runId}`}
          >
            <div className="aiwb-candidate-alert__text">该确认操作已过期，请重新发起</div>
          </div>
        ) : null}

        {hasConflict ? (
          <div
            className="aiwb-candidate-alert aiwb-candidate-alert--error"
            role="alert"
            data-testid={`ai-agent-conflict-${pendingRun.runId}`}
          >
            <div className="aiwb-candidate-alert__text">{conflictMessage}</div>
            {onRefreshOnConflict ? (
              <div className="aiwb-candidate-alert__action">
                <button
                  type="button"
                  className="aiwb-btn aiwb-btn--outline"
                  disabled={busy || isExpired}
                  style={{ border: '1px solid var(--awb-accent-line)' }}
                  onClick={handleRefreshClick}
                >
                  <RefreshIcon size={13} strokeWidth={2.1} />
                  <span>刷新最新数据</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="aiwb-card-stack">
          {pendingRun.pendingActions.map(renderDraftRow)}
        </div>

        {isInlineSummary && validationErrorsByFieldKey.size > 0 ? (
          <div
            className="aiwb-candidate-alert aiwb-candidate-alert--error"
            role="alert"
            data-testid={`ai-agent-inline-validation-alert-${pendingRun.runId}`}
          >
            <div className="aiwb-candidate-alert__text">
              工作台中有未修正的参数错误，请点击「在工作台细调」修改
            </div>
          </div>
        ) : null}

        <div
          className="aiwb-card__actions aiwb-card__actions--footer"
          style={{ flexWrap: 'wrap', gap: 8 }}
        >
          <button
            type="button"
            className="aiwb-btn aiwb-btn--primary"
            disabled={!canApprove}
            onClick={handleApproveClick}
          >
            {busy ? <LoaderIcon size={14} /> : <CheckIcon size={14} strokeWidth={2.2} />}
            <span>{approveButtonLabel}</span>
          </button>
          {isInlineSummary && onOpenInInspector ? (
            <button
              type="button"
              className="aiwb-btn aiwb-btn--outline"
              data-testid={`ai-agent-open-inspector-${pendingRun.runId}`}
              disabled={controlsDisabled}
              style={{ border: '1px solid var(--awb-accent-line)' }}
              onClick={onOpenInInspector}
            >
              <PenLineIcon size={14} strokeWidth={2.1} />
              <span>在工作台细调</span>
            </button>
          ) : null}
          <button
            type="button"
            className="aiwb-btn aiwb-btn--soft"
            disabled={busy}
            style={{ border: '1px solid var(--awb-border-strong)' }}
            onClick={handleRejectClick}
          >
            <CloseIcon size={14} strokeWidth={2.2} />
            <span>{isExpired ? '移除' : '取消操作'}</span>
          </button>
        </div>
      </div>
    </section>
  );
};
