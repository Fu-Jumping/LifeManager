import { useState } from 'react';
import type { AIActionExecution } from '../../types/ai';
import { ArrowRightIcon, CheckCircleIcon, ChevronDownIcon, UndoIcon } from './aiWorkbenchIcons';
import { resolveCompletedActionTarget, type CompletedActionTarget } from './completedActionTargets';

const DEFAULT_VISIBLE_COUNT = 3;

type CompletedActionKind = 'delete' | 'restore' | 'create' | 'update' | 'action';

const classifyCompletedAction = (
  commandName: string,
): { kind: CompletedActionKind; label: string } => {
  const cmd = commandName.trim();
  if (/(?:softDelete|soft_delete|\.delete|archive|forget)/i.test(cmd)) {
    return { kind: 'delete', label: '删除' };
  }
  if (/restore/i.test(cmd)) {
    return { kind: 'restore', label: '恢复' };
  }
  if (/(?:\.create|save_fact|save_commitment|create_note|create_dir)/i.test(cmd)) {
    return { kind: 'create', label: '新增' };
  }
  if (
    /(?:update|markStatus|replace|append|set|checkIn|log|upsert|rename|move|act|consolidate|start|pause|resume|stop)/i.test(
      cmd,
    )
  ) {
    return { kind: 'update', label: '更新' };
  }
  return { kind: 'action', label: '已执行' };
};

export interface CompletedActionsCardProps {
  messageId: string;
  executions: readonly AIActionExecution[];
  busyExecutionIds?: ReadonlySet<string>;
  /** 回合进行中禁用会卸载工作台的页面跳转，避免打断流式回复。 */
  busy?: boolean;
  /** 显式禁用所有「去查看」跳转入口（用于外部强制锁定导航的场景）。 */
  navigationDisabled?: boolean;
  onUndoExecution: (executionId: string) => void;
  onUndoMultipleExecutions?: (executionIds: string[]) => void;
  onNavigateToTarget?: (target: CompletedActionTarget, execution: AIActionExecution) => void;
  canNavigateToTarget?: (target: CompletedActionTarget) => boolean;
}

/**
 * 回复正文下方的纸面工作成果卡片：
 * 展示本条回复已完成的写入/修改/删除摘要，支持单条撤销与多条「全部撤销」。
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
}: CompletedActionsCardProps) => {
  const [expanded, setExpanded] = useState(false);

  if (executions.length === 0) {
    return null;
  }

  const undoneCount = executions.filter((exec) => Boolean(exec.undoneAt)).length;
  const allUndone = undoneCount === executions.length;
  const undoableIds = executions
    .filter((exec) => !exec.undoneAt && exec.undoAvailable)
    .map((exec) => exec.id);
  const anyUndoBusy = executions.some((exec) => busyExecutionIds?.has(exec.id));

  const headerTitle = allUndone
    ? `已撤销 ${executions.length} 项操作`
    : undoneCount > 0
      ? `已完成 ${executions.length} 项操作 · 已撤销 ${undoneCount} 项`
      : `已完成 ${executions.length} 项操作`;

  const hasOverflow = executions.length > DEFAULT_VISIBLE_COUNT;
  const visibleExecutions =
    hasOverflow && !expanded
      ? executions.slice(0, DEFAULT_VISIBLE_COUNT)
      : executions;

  return (
    <section
      className="aiwb-done-card"
      data-testid="ai-completed-actions-card"
      data-message-id={messageId}
      data-all-undone={allUndone ? 'true' : undefined}
      role="region"
      aria-label={headerTitle}
    >
      <div className="aiwb-done-card__head">
        <div className="aiwb-done-card__title-wrap">
          <span className="aiwb-done-card__icon" aria-hidden="true">
            <CheckCircleIcon size={15} />
          </span>
          <span className="aiwb-done-card__title">{headerTitle}</span>
        </div>
        {undoableIds.length > 1 && onUndoMultipleExecutions ? (
          <div className="aiwb-done-card__head-actions">
            <button
              type="button"
              className="aiwb-done-card__btn aiwb-done-card__btn--undo-all"
              data-testid="ai-completed-actions-undo-all"
              aria-label="全部撤销"
              disabled={anyUndoBusy || busy}
              onClick={() => {
                if (anyUndoBusy || busy) {
                  return;
                }
                onUndoMultipleExecutions(undoableIds);
              }}
            >
              <UndoIcon size={12} />
              <span>全部撤销</span>
            </button>
          </div>
        ) : null}
      </div>

      <ul className="aiwb-done-card__list">
        {visibleExecutions.map((exec) => {
          const undone = Boolean(exec.undoneAt);
          const isBusy = Boolean(busyExecutionIds?.has(exec.id));
          const itemUndoBusy = isBusy || anyUndoBusy;
          const undoDisabled = itemUndoBusy || busy;
          const { kind, label: kindLabel } = classifyCompletedAction(exec.commandName);
          const resolvedTarget = undone ? null : resolveCompletedActionTarget(exec.commandName);
          const target = resolvedTarget && (!canNavigateToTarget || canNavigateToTarget(resolvedTarget))
            ? resolvedTarget
            : null;
          const isNavigateDisabled =
            itemUndoBusy || navigationDisabled || Boolean(busy && target?.kind === 'page');

          return (
            <li
              key={exec.id}
              className="aiwb-done-card__item"
              data-testid={`ai-completed-action-item-${exec.id}`}
              data-undone={undone ? 'true' : undefined}
            >
              <span className={`aiwb-done-card__kind aiwb-done-card__kind--${kind}`}>
                {kindLabel}
              </span>
              <span className="aiwb-done-card__summary">{exec.resultSummary}</span>
              <span className="aiwb-done-card__item-actions">
                {target && onNavigateToTarget ? (
                  <button
                    type="button"
                    className="aiwb-done-card__btn aiwb-done-card__btn--open"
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
                    <ArrowRightIcon size={11} strokeWidth={2.2} />
                  </button>
                ) : null}
                {undone ? (
                  <span
                    className="aiwb-done-card__badge"
                    data-testid={`ai-completed-action-undone-${exec.id}`}
                  >
                    已撤销
                  </span>
                ) : exec.undoAvailable ? (
                  <button
                    type="button"
                    className="aiwb-done-card__btn aiwb-done-card__btn--undo"
                    data-testid={`ai-completed-action-undo-${exec.id}`}
                    aria-label={`撤销 ${exec.resultSummary}`}
                    disabled={undoDisabled}
                    onClick={() => {
                      if (undoDisabled) {
                        return;
                      }
                      onUndoExecution(exec.id);
                    }}
                  >
                    <UndoIcon size={12} />
                    <span>撤销</span>
                  </button>
                ) : (
                  <span className="aiwb-done-card__badge aiwb-done-card__badge--done">
                    已完成
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      {hasOverflow ? (
        <div className="aiwb-done-card__foot">
          <button
            type="button"
            className="aiwb-done-card__btn aiwb-done-card__btn--toggle"
            data-testid="ai-completed-actions-toggle"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? '收起其余操作'
                : `展开其余 ${executions.length - DEFAULT_VISIBLE_COUNT} 项操作`
            }
            onClick={() => setExpanded((current) => !current)}
          >
            <span
              className="aiwb-done-card__chevron"
              data-open={expanded ? 'true' : undefined}
              aria-hidden="true"
            >
              <ChevronDownIcon size={12} strokeWidth={2.3} />
            </span>
            <span>
              {expanded
                ? '收起'
                : `展开其余 ${executions.length - DEFAULT_VISIBLE_COUNT} 项`}
            </span>
          </button>
        </div>
      ) : null}
    </section>
  );
};
