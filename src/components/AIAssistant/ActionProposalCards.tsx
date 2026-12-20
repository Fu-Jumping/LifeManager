import type { AIActionExecution, AIActionProposal } from '../../types/ai';
import { ChevronRightIcon, LightbulbIcon, MoonIcon } from './aiWorkbenchIcons';

export interface ActionProposalCardsProps {
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  selectedProposalId?: string;
  busy?: boolean;
  busyProposalIds?: ReadonlySet<string>;
  busyExecutionIds?: ReadonlySet<string>;
  /** reflection 变体用于周复盘行动提案：确认行动 / 婉拒。 */
  variant?: 'default' | 'reflection';
  onConfirm: (proposalId: string) => void;
  onReject: (proposalId: string) => void;
  onUndo: (executionId: string) => void;
  /**
   * 「在右侧展开该提案」入口。只在提案卡位于消息流内时提供；
   * 右栏动作页签自己就是展示位，不传则标题渲染为纯文本，避免假链接。
   */
  onInspect?: (proposalId: string) => void;
}

const getModeTag = (
  proposal: AIActionProposal,
  variant: 'default' | 'reflection',
  execution?: AIActionExecution,
): string => {
  if (proposal.executionMode === 'blocked' || proposal.riskLevel === 'blocked') {
    return '已阻止';
  }
  if (proposal.status === 'undone' || Boolean(execution?.undoneAt)) {
    return '已撤销';
  }
  if (proposal.status === 'rejected') {
    return variant === 'reflection' ? '已婉拒' : '已拒绝';
  }
  if (proposal.status === 'executed' || Boolean(execution)) {
    return '已执行';
  }
  if (proposal.riskLevel === 'high') {
    return '高风险';
  }
  return proposal.executionMode === 'auto' ? '自动' : '需确认';
};

const formatChange = (
  change: NonNullable<AIActionProposal['preview']>['fieldChanges'][number],
): string => `${change.before ?? '空'} → ${change.after ?? '空'}`;

/** 规格 AREA-08/09：动作提案卡（更新类含变更行 + 联动展开按钮）。 */
export const ActionProposalCards = ({
  proposals,
  executions,
  selectedProposalId,
  busy = false,
  busyProposalIds,
  busyExecutionIds,
  variant = 'default',
  onConfirm,
  onReject,
  onUndo,
  onInspect,
}: ActionProposalCardsProps) => (
  <div className="aiwb-card-stack">
    {proposals.map((proposal) => {
      const execution = executions.find((item) => item.proposalId === proposal.id);
      const blocked = proposal.executionMode === 'blocked' || proposal.riskLevel === 'blocked';
      const rejected = proposal.status === 'rejected';
      const undone = proposal.status === 'undone' || Boolean(execution?.undoneAt);
      const executed = proposal.status === 'executed' || Boolean(execution);
      const terminal = blocked || executed || rejected || undone;
      const isHighRisk = !terminal && proposal.riskLevel === 'high';
      // 侧边栏#1：自动执行失败的提案放开确认按钮——auto 提案没有对应执行记录且仍为
      // pending，即自动执行失败/未落地（数据层已同步降级 confirm），页面确认处理器
      // 本就不限 executionMode，这里补齐 UI 半边。
      const failedAutoPending = proposal.executionMode === 'auto'
        && proposal.status === 'pending'
        && !execution;
      const canConfirm = !terminal
        && (proposal.executionMode === 'confirm' || failedAutoPending);
      const canReject = !terminal;
      const proposalBusy = Boolean(busy || busyProposalIds?.has(proposal.id));
      const executionBusy = Boolean(busy || (execution && busyExecutionIds?.has(execution.id)));
      const selected = selectedProposalId === proposal.id;
      const hasPreview = Boolean(proposal.preview?.fieldChanges?.length);
      const tagClassName = blocked
        ? 'aiwb-btn--state'
        : isHighRisk
          ? 'aiwb-btn--warn'
          : 'aiwb-btn--tag';

      return (
        <section
          key={proposal.id}
          className={`aiwb-card${
            blocked ? ' aiwb-card--blocked' : selected ? ' aiwb-card--selected' : ''
          }`}
          role="group"
          aria-label={`动作摘要 ${proposal.title}`}
          data-selected={selected || undefined}
        >
          <div className="aiwb-card__main">
            <span className="aiwb-card__icon" style={selected ? { background: 'var(--lm-paper-accent-soft)' } : undefined}>
              {hasPreview ? (
                <MoonIcon size={16} strokeWidth={2.1} />
              ) : (
                <LightbulbIcon size={16} strokeWidth={2.1} />
              )}
            </span>
            <div className="aiwb-card__spacer">
              <p className="aiwb-card__title">
                {onInspect ? (
                  <button
                    type="button"
                    className="aiwb-card__title aiwb-card__title--link"
                    onClick={() => onInspect(proposal.id)}
                  >
                    {proposal.title}
                  </button>
                ) : (
                  <span>{proposal.title}</span>
                )}
                {selected ? (
                  <span className="aiwb-card__badge">已在右侧展开</span>
                ) : null}
              </p>
            </div>
            <div className="aiwb-card__actions">
              <span className={`aiwb-btn ${tagClassName}`}>
                {getModeTag(proposal, variant, execution)}
              </span>
              {canConfirm ? (
                <button
                  type="button"
                  className="aiwb-btn aiwb-btn--primary"
                  aria-label={variant === 'reflection' ? '确认行动' : '确认'}
                  disabled={proposalBusy}
                  onClick={() => onConfirm(proposal.id)}
                >
                  {variant === 'reflection' ? '确认行动' : '确认'}
                </button>
              ) : null}
              {canReject ? (
                <button
                  type="button"
                  className="aiwb-btn aiwb-btn--soft"
                  aria-label={variant === 'reflection' ? '婉拒' : '拒绝'}
                  disabled={proposalBusy}
                  onClick={() => onReject(proposal.id)}
                >
                  {variant === 'reflection' ? '婉拒' : '拒绝'}
                </button>
              ) : null}
              {execution?.undoAvailable && !execution.undoneAt ? (
                <>
                  <span className="aiwb-btn aiwb-btn--tag">可撤销</span>
                  <button
                    type="button"
                    className="aiwb-btn aiwb-btn--undo"
                    aria-label="撤销"
                    disabled={executionBusy}
                    onClick={() => onUndo(execution.id)}
                  >
                    撤销
                  </button>
                </>
              ) : null}
              {hasPreview && onInspect ? (
                <button
                  type="button"
                  className="aiwb-icon-btn"
                  aria-label={`在详情栏查看 ${proposal.title}`}
                  onClick={() => onInspect(proposal.id)}
                >
                  <ChevronRightIcon size={12} strokeWidth={2.6} />
                </button>
              ) : null}
            </div>
          </div>
          {proposal.summary || proposal.preview ? (
            <div className="aiwb-card__body">
              {proposal.summary ? (
                <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal', marginTop: 0 }}>
                  {proposal.summary}
                </p>
              ) : null}
              {proposal.preview ? (
                <div className="aiwb-diff">
                  <span className="aiwb-diff__value">{proposal.preview.targetLabel}</span>
                  {proposal.preview.fieldChanges.map((change) => (
                    <span key={`${proposal.id}-${change.field}`} className="aiwb-diff">
                      <span>{change.label}</span>
                      <span className="aiwb-diff__value">{formatChange(change)}</span>
                    </span>
                  ))}
                  {proposal.preview.impactSummary ? (
                    <span className="aiwb-diff__impact">{proposal.preview.impactSummary}</span>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      );
    })}
  </div>
);
