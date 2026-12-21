import { useEffect, useId, useMemo, useState } from 'react';
import { DSCheckbox, DSInput, DSTextarea } from '../design-system';
import {
  CheckIcon,
  CloseIcon,
  LoaderIcon,
  RefreshIcon,
  ShieldAlertIcon,
} from './aiWorkbenchIcons';
import type { AgentPendingActionDraft, AgentPendingRunSummary } from '../../types/aiAgent';

export interface AgentPendingApprovalApproveInput {
  runId: string;
  approvedToolCallIds: string[];
  modifiedArgsByToolCallId: Record<string, Record<string, unknown>>;
}

export interface AgentPendingApprovalCardProps {
  pendingRun: AgentPendingRunSummary;
  busy?: boolean;
  conflictMessage?: string | null;
  /** full：右栏完整表单编辑器；inline-summary：流内轻摘要卡（含可编辑字段时不再重复渲染输入框）。 */
  presentation?: 'full' | 'inline-summary';
  onOpenInInspector?: () => void;
  onApprove: (input: AgentPendingApprovalApproveInput) => void;
  onReject: (runId: string) => void;
  onRefreshOnConflict?: (runId: string) => void;
}

type EditableFieldKey = 'title' | 'planDate' | 'content';

interface EditableFieldSpec {
  field: EditableFieldKey;
  initialValue: string;
  nestedInChanges: boolean;
}

const EDITABLE_FIELD_ORDER: readonly EditableFieldKey[] = ['title', 'planDate', 'content'];

const EDITABLE_FIELD_LABELS: Record<EditableFieldKey, string> = {
  title: '标题',
  planDate: '计划日期',
  content: '内容',
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const extractEditableFields = (args: Record<string, unknown>): EditableFieldSpec[] => {
  const fields: EditableFieldSpec[] = [];
  const nestedChanges = isPlainRecord(args.changes) ? args.changes : null;

  for (const field of EDITABLE_FIELD_ORDER) {
    if (typeof args[field] === 'string') {
      fields.push({
        field,
        initialValue: args[field] as string,
        nestedInChanges: false,
      });
    } else if (nestedChanges && typeof nestedChanges[field] === 'string') {
      fields.push({
        field,
        initialValue: nestedChanges[field] as string,
        nestedInChanges: true,
      });
    }
  }

  return fields;
};

const buildActionSignature = (pendingRun: AgentPendingRunSummary): string =>
  `${pendingRun.runId}::${pendingRun.updatedAt}::${pendingRun.pendingActions.map((item) => item.toolCallId).join(',')}`;

/**
 * Tier B 待确认操作审批卡：支持逐项勾选、内联修改可编辑参数、冲突告警与刷新恢复。
 */
export const AgentPendingApprovalCard = ({
  pendingRun,
  busy = false,
  conflictMessage,
  presentation = 'full',
  onOpenInInspector,
  onApprove,
  onReject,
  onRefreshOnConflict,
}: AgentPendingApprovalCardProps) => {
  const instanceId = useId();
  const actionSignature = buildActionSignature(pendingRun);

  const [selectedToolCallIds, setSelectedToolCallIds] = useState<string[]>(() =>
    pendingRun.pendingActions.map((action) => action.toolCallId));
  const [editedValuesByToolCallId, setEditedValuesByToolCallId] = useState<
    Record<string, Partial<Record<EditableFieldKey, string>>>
  >({});

  useEffect(() => {
    setSelectedToolCallIds(pendingRun.pendingActions.map((action) => action.toolCallId));
    setEditedValuesByToolCallId({});
  }, [actionSignature]);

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
  const hasEditableFields = useMemo(
    () => pendingRun.pendingActions.some(
      (draft) => (editableFieldsByToolCallId.get(draft.toolCallId)?.length ?? 0) > 0,
    ),
    [editableFieldsByToolCallId, pendingRun.pendingActions],
  );
  const isInlineSummary = presentation === 'inline-summary';

  const toggleActionSelection = (toolCallId: string, checked: boolean) => {
    setSelectedToolCallIds((current) => {
      if (checked) {
        return current.includes(toolCallId) ? current : [...current, toolCallId];
      }
      return current.filter((id) => id !== toolCallId);
    });
  };

  const updateFieldValue = (toolCallId: string, field: EditableFieldKey, value: string) => {
    setEditedValuesByToolCallId((current) => ({
      ...current,
      [toolCallId]: {
        ...current[toolCallId],
        [field]: value,
      },
    }));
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
          if (spec.nestedInChanges) {
            nestedDiff[spec.field] = nextVal;
          } else {
            topLevelDiff[spec.field] = nextVal;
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

    return (
      <div
        key={draft.toolCallId}
        className={`aiwb-fieldcard${checked ? '' : ' aiwb-fieldcard--dimmed'}`}
        role="group"
        aria-label={draft.label}
        data-testid={`ai-agent-pending-action-${draft.toolCallId}`}
        data-selected={checked ? 'true' : 'false'}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          minWidth: 0,
          opacity: checked ? 1 : 0.58,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <DSCheckbox
            checked={checked}
            disabled={busy}
            onChange={(nextChecked) => toggleActionSelection(draft.toolCallId, nextChecked)}
          >
            <span style={{ fontWeight: 600 }}>{draft.label}</span>
          </DSCheckbox>
          {draft.summary ? (
            <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal', paddingLeft: 24 }}>
              {draft.summary}
            </p>
          ) : null}
        </div>
        {specs.length > 0 ? (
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
                    {EDITABLE_FIELD_LABELS[spec.field]}
                  </label>
                  {spec.field === 'content' ? (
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
                      value={currentValue}
                      placeholder={spec.field === 'planDate' ? '日期，如 2026-05-10' : undefined}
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
          {isInlineSummary && hasEditableFields ? (
            pendingRun.pendingActions.map((draft) => (
              <div
                key={draft.toolCallId}
                className="aiwb-fieldcard aiwb-fieldcard--summary"
                role="group"
                aria-label={draft.label}
                data-testid={`ai-agent-pending-action-${draft.toolCallId}`}
              >
                <p className="aiwb-card__title" style={{ margin: 0 }}>{draft.label}</p>
                {draft.summary ? (
                  <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal', marginTop: 4 }}>
                    {draft.summary}
                  </p>
                ) : null}
              </div>
            ))
          ) : (
            pendingRun.pendingActions.map(renderDraftRow)
          )}
        </div>

        <div
          className="aiwb-card__actions aiwb-card__actions--footer"
          style={{ flexWrap: 'wrap', gap: 8 }}
        >
          {isInlineSummary && hasEditableFields && onOpenInInspector ? (
            <>
              <button
                type="button"
                className="aiwb-btn aiwb-btn--primary"
                data-testid={`ai-agent-open-inspector-${pendingRun.runId}`}
                disabled={busy}
                onClick={onOpenInInspector}
              >
                <CheckIcon size={14} strokeWidth={2.2} />
                <span>在工作台核对并执行</span>
              </button>
              <button
                type="button"
                className="aiwb-btn aiwb-btn--soft"
                disabled={busy}
                onClick={() => onReject(pendingRun.runId)}
              >
                <CloseIcon size={14} strokeWidth={2.2} />
                <span>取消操作</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="aiwb-btn aiwb-btn--primary"
                disabled={!canApprove}
                onClick={handleApproveClick}
              >
                {busy ? <LoaderIcon size={14} /> : <CheckIcon size={14} strokeWidth={2.2} />}
                <span>确认执行</span>
              </button>
              {isInlineSummary && onOpenInInspector ? (
                <button
                  type="button"
                  className="aiwb-btn aiwb-btn--outline"
                  data-testid={`ai-agent-open-inspector-${pendingRun.runId}`}
                  disabled={busy}
                  onClick={onOpenInInspector}
                >
                  <span>在工作台查看</span>
                </button>
              ) : null}
              <button
                type="button"
                className="aiwb-btn aiwb-btn--soft"
                disabled={busy}
                onClick={() => onReject(pendingRun.runId)}
              >
                <CloseIcon size={14} strokeWidth={2.2} />
                <span>取消操作</span>
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
