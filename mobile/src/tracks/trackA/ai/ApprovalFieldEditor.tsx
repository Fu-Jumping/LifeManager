import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  extractEditableFields,
  type EditableFieldSpec,
} from '@/ai/riskPolicyAndOcc';
import {
  PaperBadge,
  PaperButton,
  PaperCard,
  PaperIcon,
} from '@/components/paper';
import type {
  AgentPendingActionDraft,
  AgentPendingRunSummary,
} from '@/shared/desktopCore';
import { usePaperTheme } from '@/theme';
import { PaperFieldInput } from '../components/PaperFieldInput';

export interface ApprovalFieldEditorProps {
  pendingRun: AgentPendingRunSummary;
  submitting?: boolean;
  isPrimaryFocus?: boolean;
  onApprove: (input: {
    runId: string;
    approvedToolCallIds: string[];
    modifiedArgsByToolCallId: Record<string, Record<string, unknown>>;
  }) => Promise<void> | void;
  onReject: (runId: string, reason?: string) => Promise<void> | void;
}

interface ActionFieldState {
  values: Record<string, string>;
  nulls: Record<string, boolean>;
}

const REQUIRED_NON_EMPTY_FIELDS = new Set(['title', 'name', 'content']);
const NON_NEGATIVE_NUMERIC_FIELDS = new Set([
  'estimatedTime',
  'estimatedMinutes',
  'duration',
  'amount',
  'calories',
  'cost',
]);

function buildInitialSelection(actions: readonly AgentPendingActionDraft[]): Record<string, boolean> {
  const initial: Record<string, boolean> = {};
  for (const action of actions) {
    initial[action.toolCallId] = true;
  }
  return initial;
}

function buildInitialFieldState(
  actions: readonly AgentPendingActionDraft[],
): Record<string, ActionFieldState> {
  const state: Record<string, ActionFieldState> = {};
  for (const action of actions) {
    const specs = extractEditableFields(
      action.toolName,
      action.args,
      action.expectedVersions,
    );
    const values: Record<string, string> = {};
    const nulls: Record<string, boolean> = {};
    for (const spec of specs) {
      values[spec.field] = spec.initialValue;
      nulls[spec.field] = spec.initialIsNull;
    }
    state[action.toolCallId] = { values, nulls };
  }
  return state;
}

function validateField(
  spec: EditableFieldSpec,
  rawValue: string,
  isNull: boolean,
): string | null {
  if (spec.readOnly) {
    return null;
  }
  if (isNull && spec.allowNull) {
    return null;
  }
  const trimmed = rawValue.trim();
  if (REQUIRED_NON_EMPTY_FIELDS.has(spec.field) && !spec.allowNull && !trimmed) {
    return `${spec.label}不能为空`;
  }
  if (spec.valueType === 'number' && !trimmed && !spec.allowNull) {
    return `${spec.label}不能为空`;
  }
  if (spec.valueType === 'number' && trimmed) {
    const num = Number(trimmed);
    if (!Number.isFinite(num)) {
      return `${spec.label}须为有效数字`;
    }
    if (NON_NEGATIVE_NUMERIC_FIELDS.has(spec.field) && num < 0) {
      return `${spec.label}不能为负数`;
    }
    if (spec.field === 'calories' && !Number.isInteger(num)) {
      return `${spec.label}须为整数`;
    }
  }
  return null;
}

/**
 * 27 字段 Schema 驱动的内联确认卡。
 * 每个待确认批次仅在主焦点卡渲染 1 个主按钮（确认写入），其余操作退居次级或描边按钮；
 * 对 summary.export_image 严格只读预览，不开放任何路径输入。
 */
export const ApprovalFieldEditor: React.FC<ApprovalFieldEditorProps> = ({
  pendingRun,
  submitting = false,
  isPrimaryFocus = true,
  onApprove,
  onReject,
}) => {
  const { tokens } = usePaperTheme();
  const [selectedMap, setSelectedMap] = useState<Record<string, boolean>>(() =>
    buildInitialSelection(pendingRun.pendingActions),
  );
  const [fieldState, setFieldState] = useState<Record<string, ActionFieldState>>(() =>
    buildInitialFieldState(pendingRun.pendingActions),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const actionsSignature = useMemo(
    () => JSON.stringify(pendingRun.pendingActions),
    [pendingRun.pendingActions],
  );
  const resetKey = `${pendingRun.runId}|${pendingRun.updatedAt}|${actionsSignature}`;
  const lastResetKeyRef = useRef(resetKey);

  useEffect(() => {
    if (lastResetKeyRef.current === resetKey) {
      return;
    }
    lastResetKeyRef.current = resetKey;
    setSelectedMap(buildInitialSelection(pendingRun.pendingActions));
    setFieldState(buildInitialFieldState(pendingRun.pendingActions));
    setErrors({});
  }, [resetKey, pendingRun.pendingActions]);

  const actionSpecs = useMemo(() => {
    const map: Record<string, EditableFieldSpec[]> = {};
    for (const action of pendingRun.pendingActions) {
      map[action.toolCallId] = extractEditableFields(
        action.toolName,
        action.args,
        action.expectedVersions,
      );
    }
    return map;
  }, [pendingRun.pendingActions]);

  const approvedToolCallIds = pendingRun.pendingActions
    .filter((action) => selectedMap[action.toolCallId] !== false)
    .map((action) => action.toolCallId);

  const toggleActionSelected = (toolCallId: string) => {
    setSelectedMap((prev) => ({
      ...prev,
      [toolCallId]: prev[toolCallId] === false,
    }));
  };

  const updateFieldValue = (toolCallId: string, field: string, value: string) => {
    setFieldState((prev) => {
      const current = prev[toolCallId] ?? { values: {}, nulls: {} };
      return {
        ...prev,
        [toolCallId]: {
          values: { ...current.values, [field]: value },
          nulls: { ...current.nulls, [field]: false },
        },
      };
    });
    const errorKey = `${toolCallId}:${field}`;
    if (errors[errorKey]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[errorKey];
        return next;
      });
    }
  };

  const toggleFieldNull = (toolCallId: string, field: string) => {
    setFieldState((prev) => {
      const current = prev[toolCallId] ?? { values: {}, nulls: {} };
      const nextIsNull = !current.nulls[field];
      return {
        ...prev,
        [toolCallId]: {
          values: current.values,
          nulls: { ...current.nulls, [field]: nextIsNull },
        },
      };
    });
    const errorKey = `${toolCallId}:${field}`;
    if (errors[errorKey]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[errorKey];
        return next;
      });
    }
  };

  const handleConfirm = async () => {
    if (approvedToolCallIds.length === 0 || submitting) {
      return;
    }

    const nextErrors: Record<string, string> = {};
    const modifiedArgsByToolCallId: Record<string, Record<string, unknown>> = {};

    for (const action of pendingRun.pendingActions) {
      if (!approvedToolCallIds.includes(action.toolCallId)) {
        continue;
      }
      const specs = actionSpecs[action.toolCallId] ?? [];
      const current = fieldState[action.toolCallId] ?? { values: {}, nulls: {} };
      const editedMap: Record<string, string | number | null> = {};

      for (const spec of specs) {
        const rawValue = current.values[spec.field] ?? spec.initialValue;
        const isNull = current.nulls[spec.field] ?? spec.initialIsNull;
        const err = validateField(spec, rawValue, isNull);
        if (err) {
          nextErrors[`${action.toolCallId}:${spec.field}`] = err;
          continue;
        }
        if (spec.readOnly) {
          continue;
        }
        if (isNull && spec.allowNull) {
          editedMap[spec.field] = null;
        } else if (spec.valueType === 'number') {
          const trimmed = rawValue.trim();
          if (trimmed) {
            editedMap[spec.field] = Number(trimmed);
          } else if (spec.allowNull) {
            editedMap[spec.field] = null;
          }
        } else if (spec.allowNull && !rawValue.trim()) {
          editedMap[spec.field] = null;
        } else {
          editedMap[spec.field] = rawValue;
        }
      }

      if (Object.keys(editedMap).length > 0) {
        modifiedArgsByToolCallId[action.toolCallId] = editedMap;
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    await onApprove({
      runId: pendingRun.runId,
      approvedToolCallIds,
      modifiedArgsByToolCallId,
    });
  };

  return (
    <PaperCard testID={`approval-card-${pendingRun.runId}`} style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <PaperIcon name="check-square" size={18} color={tokens.warnStrong} />
          <Text style={[styles.cardTitle, { color: tokens.text }]}>待确认操作</Text>
        </View>
        <PaperBadge label={`${pendingRun.pendingActions.length} 项`} tone="warn" />
      </View>

      {pendingRun.pendingActions.map((action, index) => {
        const selected = selectedMap[action.toolCallId] !== false;
        const specs = actionSpecs[action.toolCallId] ?? [];
        const current = fieldState[action.toolCallId] ?? { values: {}, nulls: {} };

        return (
          <View
            key={action.toolCallId}
            testID={`approval-action-${action.toolCallId}`}
            style={[
              styles.actionBlock,
              index > 0
                ? { borderTopWidth: 1, borderTopColor: tokens.line, paddingTop: 14 }
                : null,
            ]}
          >
            <Pressable
              testID={`approval-toggle-${action.toolCallId}`}
              accessibilityRole="checkbox"
              accessibilityLabel={action.label}
              accessibilityState={{ checked: selected, disabled: submitting }}
              disabled={submitting}
              onPress={() => toggleActionSelected(action.toolCallId)}
              style={({ pressed }) => [
                styles.selectRow,
                {
                  borderColor: selected ? tokens.text : tokens.lineStrong,
                  backgroundColor: selected ? tokens.surfaceSubtle : tokens.surface,
                  borderRadius: tokens.radiusMd,
                  opacity: submitting ? 0.56 : pressed ? 0.84 : 1,
                },
              ]}
            >
              <PaperIcon
                name={selected ? 'check-square' : 'minus-circle'}
                size={18}
                color={selected ? tokens.accentStrong : tokens.textTertiary}
              />
              <View style={styles.selectTextCol}>
                <Text style={[styles.actionLabel, { color: tokens.text }]}>{action.label}</Text>
                <Text style={[styles.actionSummary, { color: tokens.textSecondary }]}>
                  {action.summary}
                </Text>
              </View>
            </Pressable>

            {action.exportPreview ? (
              <View
                testID={`approval-export-preview-${action.toolCallId}`}
                style={[
                  styles.exportPreview,
                  { borderTopWidth: 1, borderTopColor: tokens.line },
                ]}
              >
                <Text style={[styles.previewRow, { color: tokens.textSecondary }]}>
                  模板：{action.exportPreview.templateLabel}
                </Text>
                <Text style={[styles.previewRow, { color: tokens.textSecondary }]}>
                  范围：{action.exportPreview.rangeLabel}
                </Text>
                <Text style={[styles.previewRow, { color: tokens.textSecondary }]}>
                  目录：{action.exportPreview.targetDir}
                </Text>
                <Text style={[styles.previewRow, { color: tokens.textSecondary }]}>
                  文件名：{action.exportPreview.expectedFileName}
                </Text>
              </View>
            ) : null}

            {selected && specs.length > 0 ? (
              <View style={styles.fieldsWrap}>
                {specs.map((spec) => {
                  const errorKey = `${action.toolCallId}:${spec.field}`;
                  return (
                    <PaperFieldInput
                      key={spec.field}
                      label={spec.label}
                      value={current.values[spec.field] ?? spec.initialValue}
                      placeholder={spec.placeholder}
                      multiline={spec.control === 'textarea'}
                      numeric={spec.control === 'number'}
                      editable={!spec.readOnly && !submitting}
                      allowNull={spec.allowNull}
                      isNull={current.nulls[spec.field] ?? spec.initialIsNull}
                      onToggleNull={() => toggleFieldNull(action.toolCallId, spec.field)}
                      note={spec.readOnly ? '该日期已锁定，不可修改' : undefined}
                      errorText={errors[errorKey]}
                      onChangeText={(next) => updateFieldValue(action.toolCallId, spec.field, next)}
                      testID={`approval-field-${action.toolCallId}-${spec.field}`}
                      clearToggleTestID={`approval-clear-${action.toolCallId}-${spec.field}`}
                    />
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      })}

      <View style={styles.footerRow}>
        <PaperButton
          label={submitting ? '写入中' : '确认写入'}
          icon="check"
          variant={isPrimaryFocus ? 'primary' : 'secondary'}
          disabled={submitting || approvedToolCallIds.length === 0}
          onPress={() => void handleConfirm()}
          testID={`approve-run-${pendingRun.runId}`}
        />
        <PaperButton
          label="暂不执行"
          icon="close"
          variant="outline"
          disabled={submitting}
          onPress={() => void onReject(pendingRun.runId)}
          testID={`reject-run-${pendingRun.runId}`}
        />
      </View>
    </PaperCard>
  );
};

const styles = StyleSheet.create({
  card: {
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  actionBlock: {
    gap: 10,
  },
  selectRow: {
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  selectTextCol: {
    flex: 1,
    gap: 2,
  },
  actionLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  actionSummary: {
    fontSize: 13,
    lineHeight: 19,
  },
  exportPreview: {
    paddingTop: 8,
    gap: 4,
  },
  previewRow: {
    fontSize: 12,
    lineHeight: 18,
  },
  fieldsWrap: {
    gap: 10,
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 4,
  },
});
