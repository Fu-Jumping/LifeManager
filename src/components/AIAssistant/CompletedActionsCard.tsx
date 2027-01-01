import { useState } from 'react';
import { DSButton, DSTag, FigmaIcon, type DSTagColor } from '../design-system';
import type { AIActionExecution } from '../../types/ai';
import {
  redactSensitiveText,
  toUserFriendlyErrorMessage,
} from '../../shared/ai/userFacingCopy';
import {
  AICardBody,
  AICardFooter,
  AICardFrame,
  AICardHeader,
} from './cards/AICardFrame';
import type { AICardState } from './cards/cardStateTypes';
import { resolveCompletedActionTarget, type CompletedActionTarget } from './completedActionTargets';

const DEFAULT_VISIBLE_COUNT = 3;

type CompletedActionKind = 'delete' | 'restore' | 'create' | 'update' | 'action';

const classifyCompletedAction = (
  commandName: string,
): { kind: CompletedActionKind; label: string; tagColor: DSTagColor } => {
  const cmd = commandName.trim();
  if (/(?:softDelete|soft_delete|\.delete|archive|forget)/i.test(cmd)) {
    return { kind: 'delete', label: '删除', tagColor: 'red' };
  }
  if (/restore/i.test(cmd)) {
    return { kind: 'restore', label: '恢复', tagColor: 'green' };
  }
  if (/(?:\.create|save_fact|save_commitment|create_note|create_dir)/i.test(cmd)) {
    return { kind: 'create', label: '新增', tagColor: 'green' };
  }
  if (
    /(?:update|markStatus|replace|append|set|checkIn|log|upsert|rename|move|act|consolidate|start|pause|resume|stop)/i.test(
      cmd,
    )
  ) {
    return { kind: 'update', label: '更新', tagColor: 'themed' };
  }
  return { kind: 'action', label: '已执行', tagColor: 'grey' };
};

export interface CompletedActionsCardProps {
  messageId: string;
  executions: readonly AIActionExecution[];
  busyExecutionIds?: ReadonlySet<string>;
  /** 回合进行中禁用撤销及会卸载工作台的页面跳转，避免并发冲突或打断流式回复（STR-23）。 */
  busy?: boolean;
  /** 显式禁用所有「去查看」跳转入口（用于外部强制锁定导航的场景）。 */
  navigationDisabled?: boolean;
  onUndoExecution: (executionId: string) => void;
  onUndoMultipleExecutions?: (executionIds: string[]) => void;
  onNavigateToTarget?: (target: CompletedActionTarget, execution: AIActionExecution) => void;
  canNavigateToTarget?: (target: CompletedActionTarget) => boolean;
  /** 可选外部写锁禁用说明（STR-28）。 */
  undoDisabledReason?: string;
}

/**
 * 回复正文下方的统一工作成果与撤销卡片（基于 AICardFrame + DS*，已去除左侧粗竖条）：
 * 展示本条回复已完成的写入/修改/删除摘要及失败脱敏原因，支持单条撤销、失败就地重试与多条「全部撤销」。
 */
export const CompletedActionsCard = ({
  messageId,
  executions,
  busyExecutionIds,
  busy = false,
  navigationDisabled = false,
  onUndoExecution,
  onUndoMultipleExecutions,
  onNavigateToTarget,
  canNavigateToTarget,
  undoDisabledReason,
}: CompletedActionsCardProps) => {
  const [expanded, setExpanded] = useState(false);

  if (executions.length === 0) {
    return null;
  }

  const undoneCount = executions.filter((exec) => Boolean(exec.undoneAt)).length;
  const failedCount = executions.filter((exec) => Boolean(exec.failureMessage) && !exec.undoneAt).length;
  const allUndone = undoneCount === executions.length;
  const undoableIds = executions
    .filter((exec) => !exec.undoneAt && exec.undoAvailable)
    .map((exec) => exec.id);
  const anyUndoBusy = executions.some((exec) => busyExecutionIds?.has(exec.id));
  const resolvedUndoReason =
    undoDisabledReason
    ?? (busy ? '回复生成中，完成后再撤销' : anyUndoBusy ? '正在撤销其他操作，请稍候' : undefined);

  const cardState: AICardState = allUndone
    ? 'undone'
    : anyUndoBusy
      ? 'running'
      : failedCount === executions.length
        ? 'failed'
        : failedCount > 0
          ? 'partial'
          : 'succeeded';

  const headerTitle = allUndone
    ? `已撤销 ${executions.length} 项操作`
    : undoneCount > 0
      ? `已完成 ${executions.length} 项操作 · 已撤销 ${undoneCount} 项`
      : failedCount > 0 && failedCount === executions.length
        ? `${executions.length} 项操作未能完成`
        : failedCount > 0
          ? `已完成 ${executions.length - failedCount} 项 · 未完成 ${failedCount} 项`
          : `已完成 ${executions.length} 项操作`;

  const hasOverflow = executions.length > DEFAULT_VISIBLE_COUNT;
  const visibleExecutions =
    hasOverflow && !expanded
      ? executions.slice(0, DEFAULT_VISIBLE_COUNT)
      : executions;

  return (
    <AICardFrame
      state={cardState}
      variant="default"
      testId="ai-completed-actions-card"
      data-message-id={messageId}
      data-all-undone={allUndone ? 'true' : undefined}
      role="region"
      aria-label={headerTitle}
    >
      <AICardHeader
        state={cardState}
        title={headerTitle}
        hideBadge
        extra={
          undoableIds.length > 1 && onUndoMultipleExecutions ? (
            <DSButton
              size="sm"
              intent="solid"
              mode="outlined"
              icon="undo"
              loading={anyUndoBusy}
              data-testid="ai-completed-actions-undo-all"
              aria-label="全部撤销"
              title={anyUndoBusy || busy ? resolvedUndoReason : undefined}
              disabled={anyUndoBusy || busy || Boolean(undoDisabledReason)}
              onClick={() => {
                if (anyUndoBusy || busy || undoDisabledReason) {
                  return;
                }
                onUndoMultipleExecutions(undoableIds);
              }}
            >
              全部撤销
            </DSButton>
          ) : null
        }
      />

      <AICardBody dense>
        <ul
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            minWidth: 0,
          }}
        >
          {visibleExecutions.map((exec) => {
            const undone = Boolean(exec.undoneAt);
            const failed = Boolean(exec.failureMessage);
            const isBusy = Boolean(busyExecutionIds?.has(exec.id));
            const itemUndoBusy = isBusy || anyUndoBusy;
            const undoDisabled = itemUndoBusy || busy || Boolean(undoDisabledReason);
            const { label: kindLabel, tagColor } = classifyCompletedAction(exec.commandName);
            const resolvedTarget = undone || failed ? null : resolveCompletedActionTarget(exec.commandName);
            const target = resolvedTarget && (!canNavigateToTarget || canNavigateToTarget(resolvedTarget))
              ? resolvedTarget
              : null;
            const isNavigateDisabled =
              itemUndoBusy || navigationDisabled || Boolean(busy && target?.kind === 'page');
            const sanitizedFailure = failed && exec.failureMessage
              ? toUserFriendlyErrorMessage(
                  redactSensitiveText(exec.failureMessage),
                  '该操作未能完成，请稍后再试。',
                )
              : null;

            return (
              <li
                key={exec.id}
                data-testid={`ai-completed-action-item-${exec.id}`}
                data-undone={undone ? 'true' : undefined}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  padding: '6px 8px',
                  borderRadius: 'var(--awb-radius-btn, var(--lm-paper-radius-sm))',
                  background: 'var(--awb-surface-soft, var(--lm-paper-surface-subtle))',
                  opacity: undone ? 0.68 : 1,
                  minWidth: 0,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <DSTag color={failed ? 'red' : undone ? 'grey' : tagColor} size="sm">
                    {failed ? '未完成' : kindLabel}
                  </DSTag>
                  <span
                    style={{
                      flex: '1 1 120px',
                      minWidth: 0,
                      fontSize: 13,
                      lineHeight: '19px',
                      color: undone
                        ? 'var(--awb-text-faint, var(--lm-paper-text-tertiary))'
                        : 'var(--awb-text, var(--lm-paper-text))',
                      textDecoration: undone ? 'line-through' : undefined,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {exec.resultSummary}
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 6,
                      flex: '0 0 auto',
                      marginInlineStart: 'auto',
                    }}
                  >
                    {target && onNavigateToTarget ? (
                      <DSButton
                        size="sm"
                        intent="themed"
                        mode="secondary"
                        data-testid={`ai-completed-action-open-${exec.id}`}
                        aria-label={`去查看 ${exec.resultSummary}`}
                        disabled={isNavigateDisabled}
                        onClick={() => {
                          if (isNavigateDisabled) {
                            return;
                          }
                          onNavigateToTarget(target, exec);
                        }}
                      >
                        <span>{target.label}</span>
                        <FigmaIcon name="arrow-right" size={12} />
                      </DSButton>
                    ) : null}
                    {undone ? (
                      <DSTag
                        color="grey"
                        size="sm"
                        data-testid={`ai-completed-action-undone-${exec.id}`}
                      >
                        已撤销
                      </DSTag>
                    ) : exec.undoAvailable ? (
                      <DSButton
                        size="sm"
                        intent={failed ? 'danger' : 'solid'}
                        mode="outlined"
                        icon={isBusy ? undefined : failed ? 'refresh' : 'undo'}
                        loading={isBusy}
                        data-testid={`ai-completed-action-undo-${exec.id}`}
                        aria-label={failed ? `重试撤销 ${exec.resultSummary}` : `撤销 ${exec.resultSummary}`}
                        title={undoDisabled ? resolvedUndoReason : undefined}
                        disabled={undoDisabled}
                        onClick={() => {
                          if (undoDisabled) {
                            return;
                          }
                          onUndoExecution(exec.id);
                        }}
                      >
                        {isBusy ? '撤销中…' : failed ? '重试撤销' : '撤销'}
                      </DSButton>
                    ) : !failed ? (
                      <DSTag color="green" size="sm">
                        已完成
                      </DSTag>
                    ) : null}
                  </span>
                </div>
                {sanitizedFailure ? (
                  <p
                    role="alert"
                    data-testid={`ai-completed-action-error-${exec.id}`}
                    style={{
                      margin: 0,
                      fontSize: 12,
                      lineHeight: '17px',
                      color: 'var(--awb-danger-strong, var(--lm-paper-danger-strong))',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {sanitizedFailure}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </AICardBody>

      {hasOverflow ? (
        <AICardFooter>
          <DSButton
            size="sm"
            intent="solid"
            mode="secondary"
            icon={expanded ? 'chevron-up' : 'chevron-down'}
            data-testid="ai-completed-actions-toggle"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? '收起其余操作'
                : `展开其余 ${executions.length - DEFAULT_VISIBLE_COUNT} 项操作`
            }
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded
              ? '收起'
              : `展开其余 ${executions.length - DEFAULT_VISIBLE_COUNT} 项`}
          </DSButton>
        </AICardFooter>
      ) : null}
    </AICardFrame>
  );
};
