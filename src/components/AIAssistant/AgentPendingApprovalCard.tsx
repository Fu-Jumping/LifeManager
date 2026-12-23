import { useEffect, useId, useMemo, useState } from 'react';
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
  | 'dueDate'
  | 'date'
  | 'startTime'
  | 'endTime'
  | 'bedTime'
  | 'wakeTime'
  | 'estimatedMinutes'
  | 'amount'
  | 'description'
  | 'note'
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
}

/** Schema 驱动的可编辑字段定义：按字段出现顺序声明，工具草稿 args 或 args.changes 命中即自动渲染编辑控件。 */
const EDITABLE_FIELD_SCHEMA: readonly EditableFieldSchemaEntry[] = [
  { field: 'title', label: '标题', control: 'text' },
  { field: 'name', label: '名称', control: 'text' },
  { field: 'planDate', label: '计划日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'dueDate', label: '截止日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'date', label: '日期', control: 'text', placeholder: '日期，如 2026-05-10' },
  { field: 'startTime', label: '开始时间', control: 'text', placeholder: '时间，如 09:00' },
  { field: 'endTime', label: '结束时间', control: 'text', placeholder: '时间，如 10:30' },
  { field: 'bedTime', label: '入睡时间', control: 'text', placeholder: '时间，如 23:30' },
  { field: 'wakeTime', label: '起床时间', control: 'text', placeholder: '时间，如 07:30' },
  { field: 'estimatedMinutes', label: '预计时长（分钟）', control: 'number', placeholder: '例如 45' },
  { field: 'amount', label: '数量 / 毫升', control: 'number', placeholder: '例如 300' },
  { field: 'description', label: '说明', control: 'textarea' },
  { field: 'note', label: '备注', control: 'textarea' },
  { field: 'content', label: '内容', control: 'textarea' },
];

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

const extractEditableFields = (args: Record<string, unknown>): EditableFieldSpec[] => {
  const fields: EditableFieldSpec[] = [];
  const nestedChanges = isPlainRecord(args.changes) ? args.changes : null;

  for (const entry of EDITABLE_FIELD_SCHEMA) {
    const topMatch = readEditableFieldValue(args, entry);
    if (topMatch) {
      fields.push({
        ...entry,
        ...topMatch,
        nestedInChanges: false,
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
        });
      }
    }
  }

  return fields;
};

const serializeEditedFieldValue = (spec: EditableFieldSpec, rawValue: string): unknown => {
  if (spec.valueType === 'number') {
    const trimmed = rawValue.trim();
    if (trimmed.length > 0) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) {
        return numeric;
      }
    }
  }
  return rawValue;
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

  const [uncontrolledSelectedIds, setUncontrolledSelectedIds] = useState<string[]>(() =>
    pendingRun.pendingActions.map((action) => action.toolCallId));
  const [uncontrolledEditedValues, setUncontrolledEditedValues] = useState<
    AgentPendingApprovalEditedValues
  >({});

  useEffect(() => {
    if (!isSelectionControlled) {
      setUncontrolledSelectedIds(pendingRun.pendingActions.map((action) => action.toolCallId));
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
      map.set(draft.toolCallId, extractEditableFields(draft.args));
    }
    return map;
  }, [pendingRun.pendingActions]);

  const selectedSet = useMemo(() => new Set(selectedToolCallIds), [selectedToolCallIds]);
  const hasConflict = Boolean(conflictMessage && conflictMessage.trim().length > 0);
  const canApprove = !busy && selectedToolCallIds.length > 0;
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
    const approvedIds: string[] = [];
    const modifiedArgsByToolCallId: Record<string, Record<string, unknown>> = {};

    for (const draft of pendingRun.pendingActions) {
      if (!selectedSet.has(draft.toolCallId)) {
        continue;
      }
      approvedIds.push(draft.toolCallId);

      const specs = editableFieldsByToolCallId.get(draft.toolCallId) ?? [];
      const edited = editedValuesByToolCallId[draft.toolCallId];
      if (!edited || specs.length === 0) {
        continue;
      }

      const topLevelDiff: Record<string, unknown> = {};
      const nestedDiff: Record<string, unknown> = {};

      for (const spec of specs) {
        const nextVal = edited[spec.field];
        if (nextVal !== undefined && nextVal !== spec.initialValue) {
          const serialized = serializeEditedFieldValue(spec, nextVal);
          if (spec.nestedInChanges) {
            nestedDiff[spec.field] = serialized;
          } else {
            topLevelDiff[spec.field] = serialized;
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

    onApprove({
      runId: pendingRun.runId,
      approvedToolCallIds: approvedIds,
      modifiedArgsByToolCallId,
    });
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: isInlineSummary ? 2 : 4, minWidth: 0 }}>
          <DSCheckbox
            checked={checked}
            disabled={busy}
            onChange={(nextChecked) => toggleActionSelection(draft.toolCallId, nextChecked)}
          >
            <span style={{ fontWeight: 600 }}>{draft.label}</span>
          </DSCheckbox>
          {showSummary ? (
            <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal', paddingLeft: 24 }}>
              {draft.summary}
            </p>
          ) : null}
        </div>
        {showInlineEditors ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 24, minWidth: 0 }}>
            {specs.map((spec) => {
              const inputId = `${instanceId}-${draft.toolCallId}-${spec.field}`;
              const currentValue = edited?.[spec.field] ?? spec.initialValue;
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
                    {spec.label}
                  </label>
                  {spec.control === 'textarea' ? (
                    <DSTextarea
                      id={inputId}
                      size="sm"
                      rows={3}
                      disabled={busy}
                      value={currentValue}
                      onChange={(event) =>
                        updateFieldValue(draft.toolCallId, spec.field, event.target.value)
                      }
                    />
                  ) : (
                    <DSInput
                      id={inputId}
                      size="sm"
                      disabled={busy}
                      inputMode={spec.control === 'number' ? 'numeric' : undefined}
                      value={currentValue}
                      placeholder={spec.placeholder}
                      onChange={(event) =>
                        updateFieldValue(draft.toolCallId, spec.field, event.target.value)
                      }
                    />
                  )}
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
              disabled={busy}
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
            onClick={() => onReject(pendingRun.runId)}
          >
            <CloseIcon size={14} strokeWidth={2.2} />
            <span>取消操作</span>
          </button>
        </div>
      </div>
    </section>
  );
};
