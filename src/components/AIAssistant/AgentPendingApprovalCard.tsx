import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DSCheckbox, DSInput, DSTextarea } from '../design-system';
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
  valueType: 'string' | 'number';
  nestedInChanges: boolean;
  readOnly: boolean;
}

/** 日期主键类工具：后端禁止在审批恢复时偷换日期实体主键，前端对应日期字段锁定为只读展示。 */
const DATE_KEYED_LOCKED_TOOLS = new Set([
  'journal.appendDailySummary',
  'journal.replaceDay',
  'journal.update_meta',
  'sleep.upsert',
  'sleep.batch_upsert',
  'sleep.softDelete',
  'diet.update',
  'diet.softDelete',
  'habitRecord.soft_delete',
  'taskOccurrence.upsert',
  'focusLog.replace',
  'course.setException',
  'water.setAmount',
  'water.set_goal',
  'water.softDeleteIntake',
  'water.restore_intake',
  'weeklyReview.append',
  'weeklyReview.replace',
  'weeklyReview.softDelete',
]);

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
  { field: 'calories', label: '热量（千卡）', control: 'number', placeholder: '例如 450' },
  { field: 'cost', label: '花费（元）', control: 'number', placeholder: '例如 25' },
  { field: 'description', label: '说明', control: 'textarea' },
  { field: 'note', label: '备注', control: 'textarea' },
  { field: 'memo', label: '备注', control: 'textarea' },
  { field: 'content', label: '内容', control: 'textarea' },
];

const isFieldIdentityLockedForTool = (toolName: string, field: EditableFieldKey): boolean => {
  if ((field === 'date' || field === 'targetDate') && DATE_KEYED_LOCKED_TOOLS.has(toolName)) {
    return true;
  }
  if (
    (field === 'startDate' || field === 'endDate' || field === 'weekStart')
    && toolName.startsWith('weeklyReview.')
  ) {
    return true;
  }
  return false;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const readEditableFieldValue = (
  record: Record<string, unknown>,
  entry: EditableFieldSchemaEntry,
): { initialValue: string; valueType: 'string' | 'number' } | null => {
  const raw = record[entry.field];
  if (typeof raw === 'string') {
    return { initialValue: raw, valueType: 'string' };
  }
  if (entry.control === 'number' && typeof raw === 'number' && Number.isFinite(raw)) {
    return { initialValue: String(raw), valueType: 'number' };
  }
  return null;
};

const extractEditableFields = (
  toolName: string,
  args: Record<string, unknown>,
): EditableFieldSpec[] => {
  const fields: EditableFieldSpec[] = [];
  const nestedChanges = isPlainRecord(args.changes) ? args.changes : null;

  for (const entry of EDITABLE_FIELD_SCHEMA) {
    const readOnly = isFieldIdentityLockedForTool(toolName, entry.field);
    const topMatch = readEditableFieldValue(args, entry);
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
      const nestedMatch = readEditableFieldValue(nestedChanges, entry);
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
  'estimatedTime',
  'estimatedMinutes',
  'duration',
  'amount',
]);

const MAX_NUMERIC_FIELD_VALUE = 1_000_000_000;

const getNumericLowerBound = (field: EditableFieldKey): number =>
  (MIN_POSITIVE_NUMERIC_FIELDS.has(field) ? 1 : 0);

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

const isValidStrictTime = (value: string): boolean => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
};

const validateEditedFieldValue = (spec: EditableFieldSpec, rawValue: string): string | null => {
  if (spec.readOnly) {
    return null;
  }
  const trimmed = rawValue.trim();
  if (spec.valueType === 'number') {
    if (!trimmed) {
      return `请输入有效的${spec.label}`;
    }
    const numeric = Number(trimmed);
    const minValue = getNumericLowerBound(spec.field);
    if (!Number.isFinite(numeric) || numeric < 0) {
      return `${spec.label}必须是非负数字`;
    }
    if (numeric < minValue) {
      return `${spec.label}不能小于 ${minValue}`;
    }
    if (numeric > MAX_NUMERIC_FIELD_VALUE) {
      return `${spec.label}不能超过 ${MAX_NUMERIC_FIELD_VALUE}`;
    }
    return null;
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
    if (!isValidStrictIsoDate(trimmed)) {
      return `${spec.label}必须为有效日期（YYYY-MM-DD）`;
    }
    return null;
  }
  if (STRICT_TIME_FIELDS.has(spec.field)) {
    if (!trimmed && !spec.initialValue.trim()) {
      return null;
    }
    if (!isValidStrictTime(trimmed)) {
      return `${spec.label}必须为有效时间（HH:mm，00:00-23:59）`;
    }
    return null;
  }
  return null;
};

const validateFields = (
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
    const err = validateEditedFieldValue(spec, currentValue);
    if (err) {
      errors.set(spec.field, err);
    }
  }

  const startDateSpec = specByField.get('startDate');
  const endDateSpec = specByField.get('endDate');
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
  if (
    !hasMultiDaySpan
    && startTimeSpec
    && endTimeSpec
    && (!startTimeSpec.readOnly || !endTimeSpec.readOnly)
  ) {
    const startTime = (valueByField.get('startTime') ?? '').trim();
    const endTime = (valueByField.get('endTime') ?? '').trim();
    if (
      !errors.has('startTime')
      && !errors.has('endTime')
      && startTime
      && endTime
      && isValidStrictTime(startTime)
      && isValidStrictTime(endTime)
      && endTime <= startTime
    ) {
      errors.set(endTimeSpec.readOnly ? 'startTime' : 'endTime', '结束时间必须晚于开始时间');
    }
  }

  return errors;
};

const serializeEditedFieldValue = (
  spec: EditableFieldSpec,
  rawValue: string,
): { ok: true; value: unknown } | { ok: false } => {
  if (validateEditedFieldValue(spec, rawValue)) {
    return { ok: false };
  }
  if (spec.valueType === 'number') {
    const trimmed = rawValue.trim();
    const numeric = Number(trimmed);
    const minValue = getNumericLowerBound(spec.field);
    if (!trimmed || !Number.isFinite(numeric) || numeric < minValue || numeric > MAX_NUMERIC_FIELD_VALUE) {
      return { ok: false };
    }
    return { ok: true, value: numeric };
  }
  if (STRICT_DATE_FIELDS.has(spec.field) || STRICT_TIME_FIELDS.has(spec.field)) {
    return { ok: true, value: rawValue.trim() };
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
    const syncNow = () => {
      setNowMs(Date.now());
    };
    syncNow();

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        syncNow();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', syncNow);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    let timerId: number | undefined;
    if (
      typeof window !== 'undefined'
      && pendingRun.status !== 'expired'
      && Number.isFinite(expiresAtMs)
    ) {
      const remainingMs = expiresAtMs - Date.now();
      if (remainingMs > 0) {
        const delayMs = Math.min(60_000, Math.max(100, remainingMs + 50));
        timerId = window.setTimeout(syncNow, delayMs);
      }
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', syncNow);
        if (timerId !== undefined) {
          window.clearTimeout(timerId);
        }
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [expiresAtMs, nowMs, pendingRun.status]);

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
      map.set(draft.toolCallId, extractEditableFields(draft.toolName, draft.args));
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
      const fieldErrors = validateFields(specs, edited);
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
      if (validateFields(specs, edited).size > 0) {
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
          const serialized = serializeEditedFieldValue(spec, nextVal);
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

  const renderDraftRow = (draft: AgentPendingActionDraft) => {
    const checked = selectedSet.has(draft.toolCallId);
    const specs = editableFieldsByToolCallId.get(draft.toolCallId) ?? [];
    const edited = editedValuesByToolCallId[draft.toolCallId];
    const showInlineEditors = !isInlineSummary && specs.length > 0;
    const trimmedSummary = draft.summary?.trim() ?? '';
    const showSummary = trimmedSummary.length > 0 && trimmedSummary !== draft.label.trim();

    return (
      <div
        key={draft.toolCallId}
        className={`aiwb-fieldcard${isInlineSummary ? ' aiwb-fieldcard--summary' : ''}${checked ? '' : ' aiwb-fieldcard--dimmed'}`}
        role="group"
        aria-label={draft.label}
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
              {draft.label}
            </span>
          </DSCheckbox>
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
                    {spec.readOnly ? `${spec.label}（不可更改）` : spec.label}
                  </label>
                  {spec.control === 'textarea' ? (
                    <DSTextarea
                      id={inputId}
                      size="sm"
                      rows={3}
                      disabled={fieldDisabled}
                      value={currentValue}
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
                      placeholder={spec.placeholder}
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
                  disabled={busy}
                  style={{ border: '1px solid var(--awb-accent-line)' }}
                  onClick={() => onRefreshOnConflict(pendingRun.runId)}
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
